-- ============================================================
-- Webhook Engine — Schema Migration
-- Creates core tables: tenants, endpoints, webhook_events, delivery_log
-- ============================================================

-- 1. tenants
-- Stores multi-tenant accounts with hashed API keys
CREATE TABLE tenants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  api_key_hash  text NOT NULL,
  plan          text NOT NULL DEFAULT 'free',
  created_at    timestamptz DEFAULT now()
);

-- 2. endpoints
-- Subscriber endpoints registered by each tenant
CREATE TABLE endpoints (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url          text NOT NULL CHECK (url LIKE 'https://%'),
  secret       text NOT NULL,
  event_types  text[] NOT NULL DEFAULT '{}',
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz DEFAULT now()
);

-- 3. webhook_events
-- Inbound webhook events with delivery state machine
CREATE TABLE webhook_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type     text NOT NULL,
  payload        jsonb NOT NULL,
  signature      text NOT NULL,
  attempt_count  int NOT NULL DEFAULT 0,
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','attempting','delivered','failed','dead')),
  next_retry_at  timestamptz DEFAULT now(),
  created_at     timestamptz DEFAULT now()
);

-- 4. delivery_log
-- Per-attempt delivery record for every endpoint
CREATE TABLE delivery_log (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      uuid NOT NULL REFERENCES webhook_events(id) ON DELETE CASCADE,
  endpoint_id   uuid NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
  attempt       int NOT NULL,
  status_code   int,
  latency_ms    int,
  response_body text,
  outcome       text CHECK (outcome IN ('success','failure','timeout')),
  attempted_at  timestamptz DEFAULT now()
);

-- ============================================================
-- Performance Indexes
-- ============================================================
CREATE INDEX idx_webhook_events_tenant_status_retry
  ON webhook_events (tenant_id, status, next_retry_at);

CREATE INDEX idx_delivery_log_event_id
  ON delivery_log (event_id);

CREATE INDEX idx_endpoints_tenant_active
  ON endpoints (tenant_id, active);
