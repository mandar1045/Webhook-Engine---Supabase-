"""
Webhook Engine — Python Client SDK

Provides functions to emit webhook events, verify signatures,
list events, and replay failed deliveries.

Requirements: requests (pip install requests)
"""

import hashlib
import hmac
import json
from typing import Any, Optional
from urllib.parse import urljoin

import requests


class WebhookEngineError(Exception):
    """Base exception for Webhook Engine SDK errors."""
    pass


class WebhookEngine:
    """
    Python client for the Webhook Engine.

    Usage:
        client = WebhookEngine(
            supabase_url="https://xyz.supabase.co",
            api_key="whe_your_api_key"
        )
        result = client.emit("order.created", {"orderId": "123"})
        print(f"Event ID: {result['id']}")
    """

    def __init__(
        self,
        supabase_url: str,
        api_key: str,
        supabase_anon_key: Optional[str] = None,
        timeout: int = 30,
    ):
        """
        Initialize the Webhook Engine client.

        Args:
            supabase_url: Base URL of the Supabase project
            api_key: Tenant API key for authentication
            supabase_anon_key: Supabase anon key for direct DB queries
            timeout: Request timeout in seconds
        """
        self.supabase_url = supabase_url.rstrip("/")
        self.api_key = api_key
        self.supabase_anon_key = supabase_anon_key
        self.timeout = timeout
        self._session = requests.Session()

    def emit(
        self,
        event_type: str,
        data: dict[str, Any],
    ) -> dict[str, str]:
        """
        Emit a webhook event to the ingest Edge Function.

        Args:
            event_type: Event type string (e.g., "order.created")
            data: Event payload data

        Returns:
            dict with 'id' key containing the created event's UUID

        Raises:
            WebhookEngineError: If the request fails
        """
        url = f"{self.supabase_url}/functions/v1/ingest"

        response = self._session.post(
            url,
            json={"type": event_type, "data": data},
            headers={
                "Content-Type": "application/json",
                "x-api-key": self.api_key,
            },
            timeout=self.timeout,
        )

        if response.status_code != 202:
            raise WebhookEngineError(
                f"Ingest failed ({response.status_code}): {response.text}"
            )

        return response.json()

    @staticmethod
    def verify_signature(
        payload: str,
        signature: str,
        secret: str,
    ) -> bool:
        """
        Verify an HMAC-SHA256 webhook signature.

        Uses hmac.compare_digest for constant-time comparison
        to prevent timing attacks.

        Args:
            payload: The raw payload string
            signature: The received hex-encoded signature
            secret: The shared webhook secret

        Returns:
            True if the signature is valid, False otherwise
        """
        expected = hmac.new(
            secret.encode("utf-8"),
            payload.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

        return hmac.compare_digest(expected, signature)

    def list_events(
        self,
        status: Optional[str] = None,
        event_type: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        """
        List webhook events via the Supabase PostgREST API.

        Requires supabase_anon_key to be set.

        Args:
            status: Filter by event status
            event_type: Filter by event type
            limit: Maximum number of results
            offset: Offset for pagination

        Returns:
            List of webhook event dicts
        """
        if not self.supabase_anon_key:
            raise WebhookEngineError(
                "supabase_anon_key is required for list_events"
            )

        url = f"{self.supabase_url}/rest/v1/webhook_events"
        params: dict[str, str] = {
            "select": "*",
            "order": "created_at.desc",
            "limit": str(limit),
            "offset": str(offset),
        }

        if status:
            params["status"] = f"eq.{status}"
        if event_type:
            params["event_type"] = f"eq.{event_type}"

        headers = {
            "apikey": self.supabase_anon_key,
            "Authorization": f"Bearer {self.supabase_anon_key}",
        }

        response = self._session.get(
            url,
            params=params,
            headers=headers,
            timeout=self.timeout,
        )

        if not response.ok:
            raise WebhookEngineError(
                f"List events failed ({response.status_code}): {response.text}"
            )

        return response.json()

    def replay_event(self, event_id: str) -> None:
        """
        Replay a webhook event by resetting its status and re-enqueuing.

        Requires supabase_anon_key to be set.

        Args:
            event_id: The UUID of the event to replay

        Raises:
            WebhookEngineError: If the request fails
        """
        if not self.supabase_anon_key:
            raise WebhookEngineError(
                "supabase_anon_key is required for replay_event"
            )

        headers = {
            "apikey": self.supabase_anon_key,
            "Authorization": f"Bearer {self.supabase_anon_key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        }

        # Reset event status
        url = f"{self.supabase_url}/rest/v1/webhook_events"
        params = {"id": f"eq.{event_id}"}
        payload = {
            "status": "pending",
            "attempt_count": 0,
            "next_retry_at": "now()",
        }

        response = self._session.patch(
            url,
            json=payload,
            params=params,
            headers=headers,
            timeout=self.timeout,
        )

        if not response.ok:
            raise WebhookEngineError(
                f"Reset event failed ({response.status_code}): {response.text}"
            )

        # Re-enqueue via RPC
        rpc_url = f"{self.supabase_url}/rest/v1/rpc/pgmq_send"
        rpc_payload = {
            "queue_name": "webhook_delivery",
            "message": {"event_id": event_id},
        }

        response = self._session.post(
            rpc_url,
            json=rpc_payload,
            headers=headers,
            timeout=self.timeout,
        )

        if not response.ok:
            raise WebhookEngineError(
                f"Re-enqueue failed ({response.status_code}): {response.text}"
            )
