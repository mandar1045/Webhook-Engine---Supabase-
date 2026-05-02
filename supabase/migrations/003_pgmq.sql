-- ============================================================
-- Webhook Engine — pgmq Queue Setup
-- Creates a durable message queue inside Postgres
-- No external brokers required
-- ============================================================

-- Enable the pgmq extension (available in Supabase)
CREATE EXTENSION IF NOT EXISTS pgmq;

-- Create the delivery queue
-- Messages contain { event_id: uuid } and are processed by
-- the deliver Edge Function
SELECT pgmq.create('webhook_delivery');
