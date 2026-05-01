"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface DeliveryAttempt {
  id: string;
  event_id: string;
  endpoint_id: string;
  attempt: number;
  status_code: number | null;
  latency_ms: number | null;
  response_body: string | null;
  outcome: "success" | "failure" | "timeout";
  attempted_at: string;
}

interface DeliveryLogProps {
  eventId: string;
}

export default function DeliveryLog({ eventId }: DeliveryLogProps) {
  const [attempts, setAttempts] = useState<DeliveryAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    async function fetchAttempts() {
      setLoading(true);
      const { data, error } = await supabase
        .from("delivery_log")
        .select("*")
        .eq("event_id", eventId)
        .order("attempted_at", { ascending: false });

      if (!error && data) {
        setAttempts(data as DeliveryAttempt[]);
      }
      setLoading(false);
    }

    fetchAttempts();
  }, [eventId]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-4 text-surface-200/40 text-sm">
        <div className="w-4 h-4 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        Loading attempts…
      </div>
    );
  }

  if (attempts.length === 0) {
    return (
      <p className="py-4 text-sm text-surface-200/40">
        No delivery attempts recorded.
      </p>
    );
  }

  const outcomeColors = {
    success: "text-success-400",
    failure: "text-danger-400",
    timeout: "text-warning-400",
  };

  return (
    <div className="space-y-2">
      {attempts.map((attempt) => (
        <div
          key={attempt.id}
          className="rounded-xl border border-white/[0.04] bg-white/[0.02] overflow-hidden transition-all duration-200"
        >
          {/* Attempt header */}
          <button
            onClick={() =>
              setExpandedId(expandedId === attempt.id ? null : attempt.id)
            }
            className="w-full flex items-center justify-between px-4 py-3 text-sm hover:bg-white/[0.02] transition-colors"
          >
            <div className="flex items-center gap-4">
              <span className="text-surface-200/50 font-mono text-xs">
                #{attempt.attempt}
              </span>
              <span className={outcomeColors[attempt.outcome]}>
                {attempt.outcome.toUpperCase()}
              </span>
              {attempt.status_code && (
                <span className="text-surface-200/50 font-mono text-xs">
                  HTTP {attempt.status_code}
                </span>
              )}
            </div>
            <div className="flex items-center gap-4">
              {attempt.latency_ms !== null && (
                <span className="text-surface-200/40 text-xs font-mono">
                  {attempt.latency_ms}ms
                </span>
              )}
              <span className="text-surface-200/30 text-xs">
                {new Date(attempt.attempted_at).toLocaleString()}
              </span>
              <svg
                className={`w-4 h-4 text-surface-200/30 transition-transform duration-200 ${
                  expandedId === attempt.id ? "rotate-180" : ""
                }`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </div>
          </button>

          {/* Expanded response body */}
          {expandedId === attempt.id && attempt.response_body && (
            <div className="px-4 pb-3 border-t border-white/[0.04]">
              <pre className="mt-3 p-3 rounded-lg bg-surface-900/60 text-xs text-surface-200/60 font-mono overflow-x-auto max-h-40">
                {attempt.response_body}
              </pre>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
