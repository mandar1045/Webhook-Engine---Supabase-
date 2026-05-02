-- ============================================================
-- Webhook Engine — pg_cron Retry Scheduler
-- Runs every minute to re-enqueue failed events and
-- move exhausted events to the dead-letter state
-- ============================================================

-- Enable pg_cron extension
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Schedule the retry job to run every minute
SELECT cron.schedule(
  'webhook-retry-scheduler',
  '* * * * *',
  $$
    -- Step 1: Re-enqueue failed events that are ready for retry
    -- Backoff schedule: 30s × 2^attempt_count
    --   attempt 1 → 30s
    --   attempt 2 → 1m
    --   attempt 3 → 2m
    --   attempt 4 → 4m
    --   attempt 5 → 8m
    --   attempt 6 → 16m
    --   attempt 7 → 32m → then DEAD
    UPDATE webhook_events
    SET
      status        = 'pending',
      next_retry_at = now() + (interval '30 seconds' * power(2, attempt_count))
    WHERE
      status        = 'failed'
      AND attempt_count < 7
      AND next_retry_at <= now();

    -- Step 2: Move exhausted events to dead-letter queue
    UPDATE webhook_events
    SET status = 'dead'
    WHERE status = 'failed'
      AND attempt_count >= 7;
  $$
);
