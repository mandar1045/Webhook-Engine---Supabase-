"use client";

import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import StatusBadge from "@/components/StatusBadge";
import DeliveryLog from "@/components/DeliveryLog";

interface WebhookEvent {
  id: string;
  event_type: string;
  payload: Record<string, unknown>;
  status: "pending" | "attempting" | "delivered" | "failed" | "dead";
  attempt_count: number;
  created_at: string;
}

type StatusFilter = "all" | "pending" | "attempting" | "delivered" | "failed" | "dead";

export default function EventsPage() {
  const [events, setEvents] = useState<WebhookEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  const fetchEvents = useCallback(async () => {
    setLoading(true);
    let query = supabase
      .from("webhook_events")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);

    if (statusFilter !== "all") query = query.eq("status", statusFilter);
    if (typeFilter) query = query.eq("event_type", typeFilter);

    const { data } = await query;
    if (data) setEvents(data as WebhookEvent[]);
    setLoading(false);
  }, [statusFilter, typeFilter]);

  useEffect(() => { fetchEvents(); }, [fetchEvents]);

  async function replayEvent(eventId: string) {
    setReplayingId(eventId);
    await supabase
      .from("webhook_events")
      .update({ status: "pending", attempt_count: 0, next_retry_at: new Date().toISOString() })
      .eq("id", eventId);

    await supabase.rpc("pgmq_send", {
      queue_name: "webhook_delivery",
      message: { event_id: eventId },
    });

    setReplayingId(null);
    fetchEvents();
  }

  const statuses: StatusFilter[] = ["all", "pending", "attempting", "delivered", "failed", "dead"];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="animate-in">
        <h1 className="text-2xl font-bold text-surface-50">Events</h1>
        <p className="text-sm text-surface-200/50 mt-1">
          Browse, filter, and replay webhook delivery events.
        </p>
      </div>

      {/* Filters */}
      <div className="glass-card p-4 animate-in">
        <div className="flex flex-wrap items-center gap-4">
          {/* Status filter */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-surface-200/50 uppercase tracking-wider">Status:</span>
            <div className="flex gap-1">
              {statuses.map((s) => (
                <button key={s} onClick={() => setStatusFilter(s)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                    statusFilter === s
                      ? "bg-brand-500/20 text-brand-400 border border-brand-500/30"
                      : "text-surface-200/50 hover:text-surface-200 hover:bg-white/[0.03]"
                  }`}>
                  {s === "all" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {/* Type filter */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-surface-200/50 uppercase tracking-wider">Type:</span>
            <input type="text" className="input-field w-48 text-xs" placeholder="e.g. order.created"
              value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} />
          </div>

          <button onClick={fetchEvents} className="btn-secondary text-xs ml-auto">
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182" />
            </svg>
            Refresh
          </button>
        </div>
      </div>

      {/* Events Table */}
      {loading ? (
        <div className="flex justify-center py-20">
          <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        </div>
      ) : events.length === 0 ? (
        <div className="glass-card flex flex-col items-center py-16 animate-in">
          <p className="text-lg font-semibold text-surface-200/60">No events found</p>
          <p className="text-sm text-surface-200/30 mt-1">Try adjusting your filters or emit some events.</p>
        </div>
      ) : (
        <div className="glass-card overflow-hidden animate-in">
          <table className="data-table">
            <thead>
              <tr>
                <th>Event ID</th>
                <th>Type</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Created</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <>
                  <tr key={event.id} className="cursor-pointer"
                    onClick={() => setExpandedId(expandedId === event.id ? null : event.id)}>
                    <td className="font-mono text-xs text-surface-200/60">{event.id.slice(0, 8)}…</td>
                    <td>
                      <span className="px-2 py-1 rounded-md bg-surface-800/40 text-xs font-mono text-brand-400">
                        {event.event_type}
                      </span>
                    </td>
                    <td><StatusBadge status={event.status} /></td>
                    <td className="text-center tabular-nums">{event.attempt_count}</td>
                    <td className="text-surface-200/40 text-xs">{new Date(event.created_at).toLocaleString()}</td>
                    <td className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        {(event.status === "failed" || event.status === "dead") && (
                          <button onClick={(e) => { e.stopPropagation(); replayEvent(event.id); }}
                            disabled={replayingId === event.id}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-brand-500/10 text-brand-400 border border-brand-500/20 hover:bg-brand-500/20 transition-all">
                            {replayingId === event.id ? "Replaying…" : "Replay"}
                          </button>
                        )}
                        <svg className={`w-4 h-4 text-surface-200/30 transition-transform ${expandedId === event.id ? "rotate-180" : ""}`}
                          fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </div>
                    </td>
                  </tr>
                  {expandedId === event.id && (
                    <tr key={`${event.id}-log`}>
                      <td colSpan={6} className="!p-4 bg-white/[0.01]">
                        <div className="mb-3">
                          <h4 className="text-xs font-semibold text-surface-200/50 uppercase tracking-wider mb-2">Payload</h4>
                          <pre className="p-3 rounded-lg bg-surface-900/60 text-xs text-surface-200/60 font-mono overflow-x-auto max-h-32">
                            {JSON.stringify(event.payload, null, 2)}
                          </pre>
                        </div>
                        <h4 className="text-xs font-semibold text-surface-200/50 uppercase tracking-wider mb-2">Delivery Attempts</h4>
                        <DeliveryLog eventId={event.id} />
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
