<p align="center">
  <h1 align="center">⚡ Webhook Engine</h1>
  <p align="center">
    <strong>Production-grade, self-hostable webhook orchestration</strong><br />
    Reliable delivery · Automatic retries · Dead-letter queuing · Full observability
  </p>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20Edge%20Functions-3ecf8e?style=flat-square&logo=supabase" />
  <img src="https://img.shields.io/badge/Queue-pgmq%20(no%20Redis)-blue?style=flat-square" />
  <img src="https://img.shields.io/badge/Dashboard-Next.js%2014-black?style=flat-square&logo=next.js" />
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" />
</p>

---

## Overview

Webhook Engine is a **zero-broker** webhook delivery system that runs entirely inside Postgres via [Supabase](https://supabase.com) primitives. No Redis. No Kafka. No RabbitMQ. Just Postgres.

### Key Features

| Feature | Implementation |
|---------|---------------|
| **Durable Message Queue** | pgmq — ACID-compliant, Postgres-native |
| **Automatic Retries** | pg_cron + exponential backoff (30s → 32m) |
| **Dead-Letter Queue** | Events auto-moved to `dead` after 7 failed attempts |
| **Multi-Tenancy** | Row-Level Security (RLS) on all tables |
| **Fan-Out Delivery** | Concurrent `Promise.all()` to all matching endpoints |
| **HMAC Signatures** | SHA-256 signing for payload integrity |
| **Observability** | PostHog delivery funnel + real-time dashboard |
| **Admin Dashboard** | Next.js 14 with glassmorphism dark UI |
| **Client SDKs** | TypeScript + Python |

---

## Architecture

```
┌─────────────┐     POST /ingest     ┌──────────────────┐
│  Client SDK  │ ──────────────────► │  Ingest Function  │
└─────────────┘                      └────────┬─────────┘
                                              │
                                    ┌─────────▼──────────┐
                                    │   webhook_events    │ (Postgres)
                                    │   pgmq queue msg    │
                                    └─────────┬──────────┘
                                              │
                                    ┌─────────▼──────────┐
                                    │  Deliver Function   │
                                    │  (pgmq.read → fan   │
                                    │   out to endpoints)  │
                                    └────────┬┬───────────┘
                                             ││
                              ┌──────────────┘└──────────────┐
                              ▼                              ▼
                     ┌────────────────┐            ┌────────────────┐
                     │  Endpoint A    │            │  Endpoint B    │
                     │  (HTTPS POST)  │            │  (HTTPS POST)  │
                     └────────────────┘            └────────────────┘
                                              │
                              ┌───────────────┘
                              ▼
                     ┌────────────────┐     ┌──────────────┐
                     │  delivery_log  │     │   pg_cron    │
                     │  (per-attempt  │     │  (retry      │
                     │   records)     │     │   scheduler) │
                     └────────────────┘     └──────────────┘
```

---

## Quick Start

### 1. Clone and configure

```bash
git clone https://github.com/your-org/webhook-engine.git
cd webhook-engine
cp .env.example .env
# Edit .env with your values
```

### 2. Start the Supabase stack

```bash
docker-compose up -d
```

This starts: Postgres (with pgmq + pg_cron), PostgREST, GoTrue Auth, Realtime, Studio, and Edge Functions Runtime.

### 3. Run migrations

Migrations auto-run on startup via the `docker-entrypoint-initdb.d` mount. To run manually:

```bash
# Using Supabase CLI
supabase db reset

# Or manually
psql -h localhost -U postgres -d postgres \
  -f supabase/migrations/001_schema.sql \
  -f supabase/migrations/002_rls.sql \
  -f supabase/migrations/003_pgmq.sql \
  -f supabase/migrations/004_cron.sql
```

### 4. Start the dashboard

```bash
cd dashboard
npm install
npm run dev
# Open http://localhost:3001
```

### 5. Test with the SDK

```typescript
import { emit, verifySignature } from '@webhook-engine/sdk';

// Emit an event
const result = await emit(
  'whe_your_api_key',
  'order.created',
  { orderId: '12345', amount: 99.99 },
  { supabaseUrl: 'http://localhost:8000' }
);

console.log('Event ID:', result.id);
```

---

## API Reference

### Ingest Endpoint

```
POST /functions/v1/ingest
```

**Headers:**
| Header | Required | Description |
|--------|----------|-------------|
| `x-api-key` | Yes | Tenant API key |
| `Content-Type` | Yes | `application/json` |

**Body:**
```json
{
  "type": "order.created",
  "data": {
    "orderId": "12345",
    "amount": 99.99
  }
}
```

**Response (202):**
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000"
}
```

**Error Responses:**
| Status | Condition |
|--------|-----------|
| `401` | Missing or invalid API key |
| `400` | Malformed payload (Zod validation details included) |
| `405` | Non-POST method |
| `500` | Internal server error |

---

## Webhook Delivery Headers

When delivering to subscriber endpoints, Webhook Engine sends these headers:

| Header | Description |
|--------|-------------|
| `Content-Type` | `application/json` |
| `X-Webhook-Sig` | HMAC-SHA256 signature of the payload |
| `X-Webhook-ID` | Unique event UUID |
| `X-Webhook-Timestamp` | ISO 8601 timestamp of event creation |

---

## Retry & Backoff Schedule

| Attempt | Backoff | Total Elapsed |
|---------|---------|--------------|
| 1 | 30 seconds | 30s |
| 2 | 1 minute | 1m 30s |
| 3 | 2 minutes | 3m 30s |
| 4 | 4 minutes | 7m 30s |
| 5 | 8 minutes | 15m 30s |
| 6 | 16 minutes | 31m 30s |
| 7 | 32 minutes | 63m 30s |
| — | **DEAD LETTER** | — |

After 7 failed attempts, the event is moved to `status = 'dead'` and no further retries are attempted.

---

## SDK Reference

### TypeScript

```bash
npm install @webhook-engine/sdk
```

```typescript
import { emit, verifySignature, listEvents, replayEvent } from '@webhook-engine/sdk';

// Emit an event
const { id } = await emit(apiKey, 'user.created', { userId: '42' }, { supabaseUrl });

// Verify incoming webhook signature
const isValid = await verifySignature(rawBody, signature, secret);

// List events with filters
const events = await listEvents(supabaseClient, { status: 'failed', limit: 50 });

// Replay a failed event
await replayEvent(supabaseClient, eventId);
```

### Python

```bash
pip install webhook-engine-sdk
```

```python
from webhook_engine import WebhookEngine

client = WebhookEngine(
    supabase_url="https://xyz.supabase.co",
    api_key="whe_your_api_key"
)

# Emit an event
result = client.emit("order.created", {"orderId": "123"})

# Verify signature
is_valid = WebhookEngine.verify_signature(payload, signature, secret)

# List events (requires supabase_anon_key)
events = client.list_events(status="failed", limit=50)

# Replay a dead event
client.replay_event("550e8400-e29b-41d4-a716-446655440000")
```

---

## Dashboard

The admin dashboard provides four pages:

| Page | Route | Features |
|------|-------|----------|
| **Overview** | `/` | Stat cards, live queue depth (Realtime), recent events |
| **Endpoints** | `/endpoints` | CRUD endpoints, toggle active, event type selection |
| **Events** | `/events` | Filterable log, expandable delivery attempts, replay button |
| **Analytics** | `/analytics` | Latency / retry rate / DLQ rate, PostHog funnel embed |

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_ANON_KEY` | Yes | Supabase anon (public) key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service role key |
| `POSTHOG_API_KEY` | No | PostHog project API key |
| `POSTHOG_HOST` | No | PostHog host (default: `https://app.posthog.com`) |
| `MAX_RETRY_ATTEMPTS` | No | Max retries before dead letter (default: `7`) |
| `DELIVERY_TIMEOUT_MS` | No | Endpoint delivery timeout (default: `10000`) |
| `QUEUE_NAME` | No | pgmq queue name (default: `webhook_delivery`) |

---

## Project Structure

```
webhook-engine/
├── supabase/
│   ├── migrations/
│   │   ├── 001_schema.sql        # Tables + indexes
│   │   ├── 002_rls.sql           # Row-Level Security policies
│   │   ├── 003_pgmq.sql          # Queue setup
│   │   └── 004_cron.sql          # Retry scheduler
│   └── functions/
│       ├── ingest/index.ts       # Event ingestion
│       └── deliver/index.ts      # Fan-out delivery worker
├── dashboard/                    # Next.js 14 admin UI
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx              # Overview
│   │   ├── endpoints/page.tsx    # Endpoint management
│   │   ├── events/page.tsx       # Event log + replay
│   │   └── analytics/page.tsx    # Metrics + PostHog
│   └── components/
│       ├── DeliveryLog.tsx
│       ├── EndpointForm.tsx
│       ├── QueueDepthWidget.tsx
│       ├── Sidebar.tsx
│       └── StatusBadge.tsx
├── sdk/
│   ├── typescript/index.ts       # TS client SDK
│   └── python/webhook_engine.py  # Python client SDK
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feat/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feat/amazing-feature`)
5. Open a Pull Request

---

## License

MIT License — see [LICENSE](LICENSE) for details.
