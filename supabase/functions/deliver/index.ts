// ============================================================
// Webhook Engine — Deliver Edge Function
// Reads from pgmq, fans out to all matching endpoints,
// writes delivery_log, updates event status, fires PostHog
// ============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// --------------- Types ---------------

interface WebhookEvent {
  id: string;
  tenant_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  signature: string;
  attempt_count: number;
  status: string;
  created_at: string;
}

interface Endpoint {
  id: string;
  tenant_id: string;
  url: string;
  secret: string;
  event_types: string[];
  active: boolean;
}

interface PgmqMessage {
  msg_id: number;
  message: {
    event_id: string;
  };
}

interface DeliveryResult {
  endpointId: string;
  statusCode: number | null;
  latencyMs: number;
  responseBody: string;
  outcome: "success" | "failure" | "timeout";
}

// --------------- Constants ---------------

const DELIVERY_TIMEOUT_MS = parseInt(
  Deno.env.get("DELIVERY_TIMEOUT_MS") ?? "10000",
  10
);
const MAX_RETRY_ATTEMPTS = parseInt(
  Deno.env.get("MAX_RETRY_ATTEMPTS") ?? "7",
  10
);
const QUEUE_NAME = Deno.env.get("QUEUE_NAME") ?? "webhook_delivery";
const POSTHOG_API_KEY = Deno.env.get("POSTHOG_API_KEY") ?? "";
const POSTHOG_HOST =
  Deno.env.get("POSTHOG_HOST") ?? "https://app.posthog.com";

// --------------- PostHog Helper ---------------

const posthogBuffer: Array<{
  event: string;
  distinct_id: string;
  properties: Record<string, unknown>;
}> = [];

function capturePostHogEvent(
  distinctId: string,
  event: string,
  properties: Record<string, unknown>
): void {
  posthogBuffer.push({
    event,
    distinct_id: distinctId,
    properties: {
      ...properties,
      $lib: "webhook-engine-deliver",
    },
  });
}

/**
 * Flushes all buffered PostHog events in a single batch request.
 * Called before the Edge Function returns — ensures no data loss.
 */
async function flushPostHogEvents(): Promise<void> {
  if (!POSTHOG_API_KEY || posthogBuffer.length === 0) return;

  try {
    await fetch(`${POSTHOG_HOST}/batch/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: POSTHOG_API_KEY,
        batch: posthogBuffer.map((e) => ({
          ...e,
          timestamp: new Date().toISOString(),
        })),
      }),
    });
  } catch {
    console.error("PostHog flush failed (non-blocking)");
  } finally {
    posthogBuffer.length = 0;
  }
}

// --------------- Helpers ---------------

function jsonResponse(
  body: Record<string, unknown>,
  status: number
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Computes HMAC-SHA256 signature using Web Crypto API.
 */
async function computeHmacSignature(
  payload: string,
  secret: string
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payload)
  );
  const signatureArray = Array.from(new Uint8Array(signatureBuffer));
  return signatureArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Delivers a webhook payload to a single endpoint with timeout.
 */
async function deliverToEndpoint(
  event: WebhookEvent,
  endpoint: Endpoint
): Promise<DeliveryResult> {
  const serializedPayload = JSON.stringify(event.payload);
  const signature = await computeHmacSignature(
    serializedPayload,
    endpoint.secret
  );

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    DELIVERY_TIMEOUT_MS
  );

  const startTime = performance.now();

  try {
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Webhook-Sig": signature,
        "X-Webhook-ID": event.id,
        "X-Webhook-Timestamp": event.created_at,
      },
      body: serializedPayload,
      signal: controller.signal,
    });

    const latencyMs = Math.round(performance.now() - startTime);
    const responseText = await response.text();
    const truncatedBody = responseText.slice(0, 1000);

    const isSuccess = response.status >= 200 && response.status < 300;

    return {
      endpointId: endpoint.id,
      statusCode: response.status,
      latencyMs,
      responseBody: truncatedBody,
      outcome: isSuccess ? "success" : "failure",
    };
  } catch (err: unknown) {
    const latencyMs = Math.round(performance.now() - startTime);
    const isTimeout =
      err instanceof DOMException && err.name === "AbortError";

    return {
      endpointId: endpoint.id,
      statusCode: null,
      latencyMs,
      responseBody: isTimeout
        ? "Request timed out"
        : err instanceof Error
        ? err.message
        : "Unknown error",
      outcome: isTimeout ? "timeout" : "failure",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

// --------------- Main Handler ---------------

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    // ---- 1. Initialize Supabase client (service role) ----
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !supabaseServiceKey) {
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // ---- 2. Read messages from pgmq (batch of up to 10) ----
    const { data: messages, error: readError } = await supabase.rpc(
      "pgmq_read",
      {
        queue_name: QUEUE_NAME,
        vt: 60, // visibility timeout: 60 seconds
        qty: 10, // read up to 10 messages
      }
    );

    if (readError) {
      console.error("pgmq read error:", readError);
      return jsonResponse({ error: "Queue read failed" }, 500);
    }

    if (!messages || (messages as PgmqMessage[]).length === 0) {
      return jsonResponse({ processed: 0, message: "No messages" }, 200);
    }

    const typedMessages = messages as PgmqMessage[];
    let processedCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;

    // ---- 3. Process each message ----
    for (const msg of typedMessages) {
      const eventId = msg.message.event_id;

      // Fetch the webhook event
      const { data: event, error: eventError } = await supabase
        .from("webhook_events")
        .select("*")
        .eq("id", eventId)
        .single<WebhookEvent>();

      if (eventError || !event) {
        console.error(`Event ${eventId} not found:`, eventError);
        // Delete orphan message from queue
        await supabase.rpc("pgmq_delete", {
          queue_name: QUEUE_NAME,
          msg_id: msg.msg_id,
        });
        continue;
      }

      // Skip already-delivered or dead events
      if (event.status === "delivered" || event.status === "dead") {
        await supabase.rpc("pgmq_delete", {
          queue_name: QUEUE_NAME,
          msg_id: msg.msg_id,
        });
        continue;
      }

      // Mark event as attempting
      await supabase
        .from("webhook_events")
        .update({ status: "attempting" })
        .eq("id", eventId);

      // ---- 4. Fetch matching active endpoints ----
      const { data: endpoints, error: endpointsError } = await supabase
        .from("endpoints")
        .select("*")
        .eq("tenant_id", event.tenant_id)
        .eq("active", true)
        .contains("event_types", [event.event_type]);

      if (endpointsError) {
        console.error("Endpoints query error:", endpointsError);
        await supabase
          .from("webhook_events")
          .update({ status: "failed" })
          .eq("id", eventId);
        await supabase.rpc("pgmq_delete", {
          queue_name: QUEUE_NAME,
          msg_id: msg.msg_id,
        });
        continue;
      }

      const typedEndpoints = (endpoints ?? []) as Endpoint[];

      if (typedEndpoints.length === 0) {
        // No endpoints to deliver to — mark as delivered (nothing to do)
        await supabase
          .from("webhook_events")
          .update({ status: "delivered" })
          .eq("id", eventId);
        await supabase.rpc("pgmq_delete", {
          queue_name: QUEUE_NAME,
          msg_id: msg.msg_id,
        });
        processedCount++;
        continue;
      }

      // ---- 5. Fan-out delivery (concurrent) ----
      const newAttemptCount = event.attempt_count + 1;

      // Fire attempted event for each endpoint
      for (const ep of typedEndpoints) {
        capturePostHogEvent(event.tenant_id, "webhook.attempted", {
          tenant_id: event.tenant_id,
          event_id: event.id,
          endpoint_id: ep.id,
          attempt_count: newAttemptCount,
        });
      }

      const deliveryResults = await Promise.all(
        typedEndpoints.map((ep) => deliverToEndpoint(event, ep))
      );

      // ---- 6. Write delivery_log entries ----
      const logEntries = deliveryResults.map((result) => ({
        event_id: eventId,
        endpoint_id: result.endpointId,
        attempt: newAttemptCount,
        status_code: result.statusCode,
        latency_ms: result.latencyMs,
        response_body: result.responseBody,
        outcome: result.outcome,
      }));

      const { error: logError } = await supabase
        .from("delivery_log")
        .insert(logEntries);

      if (logError) {
        console.error("Delivery log insert error:", logError);
      }

      // ---- 7. Determine overall event outcome ----
      const allSucceeded = deliveryResults.every(
        (r) => r.outcome === "success"
      );
      const anyFailed = deliveryResults.some(
        (r) => r.outcome !== "success"
      );

      if (allSucceeded) {
        // All endpoints received the webhook successfully
        await supabase
          .from("webhook_events")
          .update({
            status: "delivered",
            attempt_count: newAttemptCount,
          })
          .eq("id", eventId);

        deliveredCount++;

        // PostHog: webhook.delivered for each successful endpoint
        for (const result of deliveryResults) {
          capturePostHogEvent(event.tenant_id, "webhook.delivered", {
            tenant_id: event.tenant_id,
            event_id: event.id,
            endpoint_id: result.endpointId,
            latency_ms: result.latencyMs,
            attempt_count: newAttemptCount,
            event_type: event.event_type,
          });
        }
      } else if (anyFailed) {
        // At least one endpoint failed
        const backoffSeconds = 30 * Math.pow(2, newAttemptCount);
        const isDead = newAttemptCount >= MAX_RETRY_ATTEMPTS;

        await supabase
          .from("webhook_events")
          .update({
            status: isDead ? "dead" : "failed",
            attempt_count: newAttemptCount,
            next_retry_at: isDead
              ? null
              : new Date(
                  Date.now() + backoffSeconds * 1000
                ).toISOString(),
          })
          .eq("id", eventId);

        failedCount++;

        // PostHog: webhook.failed for each failed endpoint
        for (const result of deliveryResults) {
          if (result.outcome !== "success") {
            capturePostHogEvent(event.tenant_id, "webhook.failed", {
              tenant_id: event.tenant_id,
              event_id: event.id,
              endpoint_id: result.endpointId,
              status_code: result.statusCode,
              outcome: result.outcome,
              attempt_count: newAttemptCount,
            });
          }
        }

        if (isDead) {
          // PostHog: webhook.dead_lettered
          capturePostHogEvent(
            event.tenant_id,
            "webhook.dead_lettered",
            {
              tenant_id: event.tenant_id,
              event_id: event.id,
              total_attempts: newAttemptCount,
              last_status_code:
                deliveryResults.find((r) => r.outcome !== "success")
                  ?.statusCode ?? null,
            }
          );
        } else {
          // PostHog: webhook.retried
          capturePostHogEvent(event.tenant_id, "webhook.retried", {
            tenant_id: event.tenant_id,
            event_id: event.id,
            attempt_count: newAttemptCount,
            backoff_seconds: backoffSeconds,
          });
        }
      }

      // ---- 8. Ack message AFTER delivery_log is written ----
      // This is crash-safe: if worker dies before this point,
      // the message becomes visible again after vt expires
      await supabase.rpc("pgmq_delete", {
        queue_name: QUEUE_NAME,
        msg_id: msg.msg_id,
      });

      processedCount++;
    }

    // ---- 9. Flush PostHog events before returning ----
    await flushPostHogEvents();

    return jsonResponse(
      {
        processed: processedCount,
        delivered: deliveredCount,
        failed: failedCount,
      },
      200
    );
  } catch (err: unknown) {
    console.error("Unhandled error in deliver:", err);
    // Best-effort flush before error return
    await flushPostHogEvents();
    const message =
      err instanceof Error ? err.message : "Internal server error";
    return jsonResponse({ error: message }, 500);
  }
});
