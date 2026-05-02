// ============================================================
// Webhook Engine — Ingest Edge Function
// Receives webhook events, validates, persists, and enqueues
// Must return 202 in under 200ms — never waits for delivery
// ============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";

// --------------- Types ---------------

interface TenantRow {
  id: string;
  name: string;
  api_key_hash: string;
  plan: string;
}

interface WebhookEventRow {
  id: string;
}

// --------------- Zod Schema ---------------

const WebhookPayloadSchema = z.object({
  type: z.string().min(1, "Event type is required"),
  data: z.record(z.string(), z.unknown()),
});

type WebhookPayload = z.infer<typeof WebhookPayloadSchema>;

// --------------- Helpers ---------------

/**
 * Hashes a string with SHA-256 and returns a hex-encoded digest.
 * Uses the Web Crypto API (Deno-native, no external deps).
 */
async function sha256Hash(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Computes an HMAC-SHA256 signature over the payload.
 * Returns a hex-encoded string.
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
 * Returns a JSON Response with the given status and body.
 */
function jsonResponse(
  body: Record<string, unknown>,
  status: number
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// --------------- PostHog Helper ---------------

const POSTHOG_API_KEY = Deno.env.get("POSTHOG_API_KEY") ?? "";
const POSTHOG_HOST =
  Deno.env.get("POSTHOG_HOST") ?? "https://app.posthog.com";

async function capturePostHogEvent(
  distinctId: string,
  event: string,
  properties: Record<string, unknown>
): Promise<void> {
  if (!POSTHOG_API_KEY) return;
  try {
    await fetch(`${POSTHOG_HOST}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: POSTHOG_API_KEY,
        event,
        distinct_id: distinctId,
        properties: {
          ...properties,
          $lib: "webhook-engine-ingest",
        },
      }),
    });
  } catch {
    // PostHog failures must never block ingest
    console.error("PostHog capture failed (non-blocking)");
  }
}

// --------------- Main Handler ---------------

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    // ---- 1. Validate HTTP method ----
    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    // ---- 2. Extract and validate API key ----
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) {
      return jsonResponse({ error: "Missing x-api-key header" }, 401);
    }

    // ---- 3. Initialize Supabase client (service role — bypasses RLS) ----
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !supabaseServiceKey) {
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // ---- 4. Look up tenant by hashed API key ----
    const keyHash = await sha256Hash(apiKey);
    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select("id, name, api_key_hash, plan")
      .eq("api_key_hash", keyHash)
      .single<TenantRow>();

    if (tenantError || !tenant) {
      return jsonResponse({ error: "Invalid API key" }, 401);
    }

    // ---- 5. Parse and validate request body ----
    let rawBody: string;
    try {
      rawBody = await req.text();
    } catch {
      return jsonResponse({ error: "Could not read request body" }, 400);
    }

    const parseResult = WebhookPayloadSchema.safeParse(
      (() => {
        try {
          return JSON.parse(rawBody);
        } catch {
          return null;
        }
      })()
    );

    if (!parseResult.success) {
      return jsonResponse(
        {
          error: "Invalid payload",
          details: parseResult.error.flatten(),
        },
        400
      );
    }

    const payload: WebhookPayload = parseResult.data;

    // ---- 6. Compute HMAC-SHA256 signature ----
    // Use the first matching endpoint secret, or a tenant-level secret
    const serializedPayload = JSON.stringify(payload.data);
    const { data: endpoints } = await supabase
      .from("endpoints")
      .select("secret")
      .eq("tenant_id", tenant.id)
      .eq("active", true)
      .limit(1);

    const signingSecret =
      endpoints && endpoints.length > 0
        ? (endpoints[0] as { secret: string }).secret
        : tenant.id; // fallback to tenant ID as HMAC key

    const signature = await computeHmacSignature(
      serializedPayload,
      signingSecret
    );

    // ---- 7. Insert webhook event ----
    const { data: event, error: insertError } = await supabase
      .from("webhook_events")
      .insert({
        tenant_id: tenant.id,
        event_type: payload.type,
        payload: payload.data,
        signature,
        status: "pending",
        attempt_count: 0,
        next_retry_at: new Date().toISOString(),
      })
      .select("id")
      .single<WebhookEventRow>();

    if (insertError || !event) {
      console.error("Insert error:", insertError);
      return jsonResponse(
        { error: "Failed to persist event" },
        500
      );
    }

    // ---- 8. Enqueue message to pgmq ----
    const { error: queueError } = await supabase.rpc("pgmq_send", {
      queue_name:
        Deno.env.get("QUEUE_NAME") ?? "webhook_delivery",
      message: { event_id: event.id },
    });

    if (queueError) {
      console.error("Queue error:", queueError);
      // Event is persisted; pg_cron will pick it up even if queue fails
    }

    // ---- 9. Fire PostHog event (non-blocking) ----
    const payloadSizeBytes = new TextEncoder().encode(
      serializedPayload
    ).length;

    // Fire-and-forget — don't await to keep latency < 200ms
    capturePostHogEvent(tenant.id, "webhook.enqueued", {
      tenant_id: tenant.id,
      event_type: payload.type,
      payload_size_bytes: payloadSizeBytes,
    });

    // ---- 10. Return 202 Accepted ----
    return jsonResponse({ id: event.id }, 202);
  } catch (err: unknown) {
    console.error("Unhandled error in ingest:", err);
    const message =
      err instanceof Error ? err.message : "Internal server error";
    return jsonResponse({ error: message }, 500);
  }
});
