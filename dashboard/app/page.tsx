"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import StatusBadge from "@/components/StatusBadge";
import QueueDepthWidget from "@/components/QueueDepthWidget";

interface WebhookEvent {
  id: string;
  event_type: string;
  status: "pending" | "attempting" | "delivered" | "failed" | "dead";
  attempt_count: number;
  created_at: string;
}

interface StatCard {
  label: string;
  value: number;
  color: string;
  accentColor: string;
  icon: React.ReactNode;
}

export default function OverviewPage() {
  const [stats, setStats] = useState({
    total: 0,
    delivered: 0,
    failed: 0,
    dead: 0,
  });
  const [recentEvents, setRecentEvents] = useState<WebhookEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchData() {
      setLoading(true);

      // Fetch counts for each status
      const statusCounts: Record<string, number> = {};
      for (const status of ["pending", "attempting", "delivered", "failed", "dead"]) {
        const { count } = await supabase
          .from("webhook_events")
          .select("*", { count: "exact", head: true })
          .eq("status", status);
        statusCounts[status] = count ?? 0;
      }

      const total = Object.values(statusCounts).reduce((a, b) => a + b, 0);

      setStats({
        total,
        delivered: statusCounts["delivered"] ?? 0,
        failed: statusCounts["failed"] ?? 0,
        dead: statusCounts["dead"] ?? 0,
      });

      // Fetch recent events
      const { data: events } = await supabase
        .from("webhook_events")
        .select("id, event_type, status, attempt_count, created_at")
        .order("created_at", { ascending: false })
        .limit(20);

      setRecentEvents((events as WebhookEvent[]) ?? []);
      setLoading(false);
    }

    fetchData();
  }, []);

  const statCards: StatCard[] = [
    {
      label: "Total Events",
      value: stats.total,
      color: "text-surface-50",
      accentColor: "#5c7cfa",
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 010 3.75H5.625a1.875 1.875 0 010-3.75z" />
        </svg>
      ),
    },
    {
      label: "Delivered",
      value: stats.delivered,
      color: "text-success-400",
      accentColor: "#22c55e",
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      ),
    },
    {
      label: "Failed",
      value: stats.failed,
      color: "text-danger-400",
      accentColor: "#ef4444",
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
        </svg>
      ),
    },
    {
      label: "Dead Letter",
      value: stats.dead,
      color: "text-surface-200/60",
      accentColor: "#64748b",
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="animate-in">
        <h1 className="text-2xl font-bold text-surface-50">Overview</h1>
        <p className="text-sm text-surface-200/50 mt-1">
          Monitor your webhook delivery pipeline in real time.
        </p>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card, i) => (
          <div
            key={card.label}
            className={`stat-card animate-in stagger-${i + 1}`}
            style={{ "--accent-color": card.accentColor } as React.CSSProperties}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-surface-200/50 uppercase tracking-wider">
                {card.label}
              </span>
              <span className="text-surface-200/30">{card.icon}</span>
            </div>
            <p className={`text-3xl font-bold tabular-nums ${card.color}`}>
              {loading ? "—" : card.value.toLocaleString()}
            </p>
          </div>
        ))}
      </div>

      {/* Queue Depth + Recent Events */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Queue Depth Widget */}
        <div className="lg:col-span-1 animate-in">
          <QueueDepthWidget />
        </div>

        {/* Recent Events */}
        <div className="lg:col-span-2 glass-card animate-in">
          <div className="px-6 py-4 border-b border-white/[0.06]">
            <h3 className="text-sm font-semibold text-surface-200">
              Recent Events
            </h3>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
            </div>
          ) : recentEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-surface-200/40">
              <svg className="w-12 h-12 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                  d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
              </svg>
              <p className="text-sm">No events yet</p>
              <p className="text-xs mt-1">Events will appear here as they are ingested.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event ID</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Attempts</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {recentEvents.map((event) => (
                    <tr key={event.id}>
                      <td className="font-mono text-xs text-surface-200/60">
                        {event.id.slice(0, 8)}…
                      </td>
                      <td>
                        <span className="px-2 py-1 rounded-md bg-surface-800/40 text-xs font-mono text-brand-400">
                          {event.event_type}
                        </span>
                      </td>
                      <td>
                        <StatusBadge status={event.status} />
                      </td>
                      <td className="text-center tabular-nums">
                        {event.attempt_count}
                      </td>
                      <td className="text-surface-200/40 text-xs">
                        {new Date(event.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
