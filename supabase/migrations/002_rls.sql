-- ============================================================
-- Webhook Engine — Row Level Security Policies
-- Ensures strict multi-tenant data isolation
-- ============================================================

-- Enable RLS on all tables
ALTER TABLE tenants        ENABLE ROW LEVEL SECURITY;
ALTER TABLE endpoints      ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_log   ENABLE ROW LEVEL SECURITY;

-- Tenants can only see their own record
CREATE POLICY "tenant_self" ON tenants
  FOR ALL
  USING (id = auth.uid());

-- Tenants can only access their own endpoints
CREATE POLICY "tenant_endpoints" ON endpoints
  FOR ALL
  USING (tenant_id = auth.uid());

-- Tenants can only access their own webhook events
CREATE POLICY "tenant_events" ON webhook_events
  FOR ALL
  USING (tenant_id = auth.uid());

-- Tenants can only see delivery logs for their own events
CREATE POLICY "tenant_delivery_log" ON delivery_log
  FOR ALL
  USING (
    event_id IN (
      SELECT id FROM webhook_events WHERE tenant_id = auth.uid()
    )
  );
