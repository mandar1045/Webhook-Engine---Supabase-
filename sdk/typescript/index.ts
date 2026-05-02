// ============================================================
// Webhook Engine — TypeScript Client SDK
// Provides emit(), verifySignature(), listEvents(), replayEvent()
// ============================================================

import { createClient, SupabaseClient } from "@supabase/supabase-js";

// --------------- Types ---------------

export interface EmitResult {
  id: string;
}

export interface EmitOptions {
  /** Base URL of the Supabase project (e.g., https://xyz.supabase.co) */
  supabaseUrl: string;
}

export interface WebhookEvent {
  id: string;
  tenant_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  signature: string;
  attempt_count: number;
  status: "pending" | "attempting" | "delivered" | "failed" | "dead";
  next_retry_at: string | null;
  created_at: string;
}

export interface ListEventsFilters {
  status?: WebhookEvent["status"];
  event_type?: string;
  limit?: number;
  offset?: number;
}

// --------------- Helpers ---------------

/**
 * Converts an ArrayBuffer to a hex-encoded string.
 */
function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Detects the crypto environment and returns appropriate HMAC functions.
 * Supports both Node.js (crypto module) and browsers/Deno (Web Crypto API).
 */
async function hmacSign(
  message: string,
  secret: string
): Promise<string> {
  // Try Web Crypto API first (browser + Deno)
  if (
    typeof globalThis.crypto !== "undefined" &&
    globalThis.crypto.subtle
  ) {
    const encoder = new TextEncoder();
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await globalThis.crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(message)
    );
    return bufferToHex(signature);
  }

  // Fallback to Node.js crypto
  const nodeCrypto = await import("crypto");
  const hmac = nodeCrypto.createHmac("sha256", secret);
  hmac.update(message);
  return hmac.digest("hex");
}

// --------------- SDK Functions ---------------

/**
 * Emits a webhook event to the ingest Edge Function.
 *
 * @param apiKey   - Tenant API key
 * @param eventType - Event type string (e.g., "order.created")
 * @param data     - Event payload data
 * @param options  - Configuration options including supabaseUrl
 * @returns Promise<EmitResult> - The created event's ID
 *
 * @example
 * ```ts
 * const result = await emit(
 *   "whe_your_api_key",
 *   "order.created",
 *   { orderId: "123", amount: 99.99 },
 *   { supabaseUrl: "https://xyz.supabase.co" }
 * );
 * console.log("Event ID:", result.id);
 * ```
 */
export async function emit(
  apiKey: string,
  eventType: string,
  data: Record<string, unknown>,
  options: EmitOptions
): Promise<EmitResult> {
  const url = `${options.supabaseUrl}/functions/v1/ingest`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
    },
    body: JSON.stringify({
      type: eventType,
      data,
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Webhook ingest failed (${response.status}): ${errorBody}`
    );
  }

  const result = (await response.json()) as EmitResult;
  return result;
}

/**
 * Verifies an HMAC-SHA256 webhook signature.
 *
 * @param payload   - The raw payload string
 * @param signature - The received signature (hex-encoded)
 * @param secret    - The shared webhook secret
 * @returns Promise<boolean> - Whether the signature is valid
 *
 * @example
 * ```ts
 * const isValid = await verifySignature(
 *   JSON.stringify(req.body),
 *   req.headers["x-webhook-sig"],
 *   "your_endpoint_secret"
 * );
 * if (!isValid) return res.status(401).send("Invalid signature");
 * ```
 */
export async function verifySignature(
  payload: string,
  signature: string,
  secret: string
): Promise<boolean> {
  const expectedSignature = await hmacSign(payload, secret);

  // Constant-time comparison to prevent timing attacks
  if (expectedSignature.length !== signature.length) {
    return false;
  }

  let result = 0;
  for (let i = 0; i < expectedSignature.length; i++) {
    result |= expectedSignature.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Lists webhook events for the authenticated tenant.
 *
 * @param supabaseClient - Authenticated Supabase client
 * @param filters        - Optional filters (status, event_type, limit, offset)
 * @returns Promise<WebhookEvent[]>
 *
 * @example
 * ```ts
 * const events = await listEvents(supabase, {
 *   status: "failed",
 *   event_type: "order.created",
 *   limit: 50,
 * });
 * ```
 */
export async function listEvents(
  supabaseClient: SupabaseClient,
  filters?: ListEventsFilters
): Promise<WebhookEvent[]> {
  let query = supabaseClient
    .from("webhook_events")
    .select("*")
    .order("created_at", { ascending: false });

  if (filters?.status) {
    query = query.eq("status", filters.status);
  }
  if (filters?.event_type) {
    query = query.eq("event_type", filters.event_type);
  }
  if (filters?.limit) {
    query = query.limit(filters.limit);
  }
  if (filters?.offset) {
    query = query.range(
      filters.offset,
      filters.offset + (filters.limit ?? 20) - 1
    );
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(`Failed to list events: ${error.message}`);
  }

  return (data ?? []) as WebhookEvent[];
}

/**
 * Replays a webhook event by resetting its status to 'pending'
 * and re-enqueuing it into pgmq.
 *
 * @param supabaseClient - Authenticated Supabase client (must have service role for rpc)
 * @param eventId        - The ID of the event to replay
 *
 * @example
 * ```ts
 * await replayEvent(supabase, "550e8400-e29b-41d4-a716-446655440000");
 * ```
 */
export async function replayEvent(
  supabaseClient: SupabaseClient,
  eventId: string
): Promise<void> {
  // Reset event status to pending
  const { error: updateError } = await supabaseClient
    .from("webhook_events")
    .update({
      status: "pending",
      attempt_count: 0,
      next_retry_at: new Date().toISOString(),
    })
    .eq("id", eventId);

  if (updateError) {
    throw new Error(`Failed to reset event: ${updateError.message}`);
  }

  // Re-enqueue into pgmq
  const { error: queueError } = await supabaseClient.rpc("pgmq_send", {
    queue_name: "webhook_delivery",
    message: { event_id: eventId },
  });

  if (queueError) {
    throw new Error(
      `Failed to re-enqueue event: ${queueError.message}`
    );
  }
}

// --------------- Default Export ---------------

export default {
  emit,
  verifySignature,
  listEvents,
  replayEvent,
};
