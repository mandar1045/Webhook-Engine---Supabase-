"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface AnalyticsStats {
  avgLatency: number;
  retryRate: number;
  dlqRate: number;
  totalDelivered: number;
  totalFailed: number;
  totalDead: number;
}

export default function AnalyticsPage() {
  const [stats, setStats] = useState<AnalyticsStats>({
    avgLatency: 0, retryRate: 0, dlqRate: 0,
    totalDelivered: 0, totalFailed: 0, totalDead: 0,
  });
  const [loading, setLoading] = useState(true);

  const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://app.posthog.com";
  const posthogDashboardId = process.env.NEXT_PUBLIC_POSTHOG_DASHBOARD_ID ?? "";

  useEffect(() => {
    async function fetchStats() {
      setLoading(true);

      // Average latency from delivery_log
      const { data: latencyData } = await supabase
        .from("delivery_log")
        .select("latency_ms")
        .not("latency_ms", "is", null)
        .order("attempted_at", { ascending: false })
        .limit(100);

      const latencies = (latencyData ?? []).map((r: { latency_ms: number }) => r.latency_ms);
      const avgLatency = latencies.length > 0
        ? Math.round(latencies.reduce((a: number, b: number) => a + b, 0) / latencies.length)
        : 0;

      // Event status counts
      const countStatus = async (status: string) => {
        const { count } = await supabase
          .from("webhook_events")
          .select("*", { count: "exact", head: true })
          .eq("status", status);
        return count ?? 0;
      };

      const totalDelivered = await countStatus("delivered");
      const totalFailed = await countStatus("failed");
      const totalDead = await countStatus("dead");

      // Events that have been retried (attempt_count > 1 among delivered)
      const { count: retriedCount } = await supabase
        .from("webhook_events")
        .select("*", { count: "exact", head: true })
        .gt("attempt_count", 1);

      const { count: totalCount } = await supabase
        .from("webhook_events")
        .select("*", { count: "exact", head: true });

      const total = totalCount ?? 1;
      const retryRate = total > 0 ? ((retriedCount ?? 0) / total) * 100 : 0;
      const dlqRate = total > 0 ? (totalDead / total) * 100 : 0;

      setStats({ avgLatency, retryRate, dlqRate, totalDelivered, totalFailed, totalDead });
      setLoading(false);
    }

    fetchStats();
  }, []);

  const metricCards = [
    {
      label: "Avg Latency",
      value: `${stats.avgLatency}ms`,
      description: "Mean delivery latency (last 100)",
      color: "from-brand-500 to-brand-700",
      textColor: "text-brand-400",
    },
    {
      label: "Retry Rate",
      value: `${stats.retryRate.toFixed(1)}%`,
      description: "Events requiring more than 1 attempt",
      color: "from-warning-500 to-warning-600",
      textColor: "text-warning-400",
    },
    {
      label: "DLQ Rate",
      value: `${stats.dlqRate.toFixed(1)}%`,
      description: "Events moved to dead-letter queue",
      color: "from-danger-500 to-danger-600",
      textColor: "text-danger-400",
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="animate-in">
        <h1 className="text-2xl font-bold text-surface-50">Analytics</h1>
        <p className="text-sm text-surface-200/50 mt-1">
          Delivery performance metrics and PostHog funnel insights.
        </p>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 animate-in">
        {metricCards.map((card) => (
          <div key={card.label} className="glass-card p-6 relative overflow-hidden">
            <div className={`absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r ${card.color}`} />
            <p className="text-xs font-semibold text-surface-200/50 uppercase tracking-wider mb-2">
              {card.label}
            </p>
            <p className={`text-3xl font-bold tabular-nums ${card.textColor}`}>
              {loading ? "—" : card.value}
            </p>
            <p className="text-xs text-surface-200/30 mt-2">{card.description}</p>
          </div>
        ))}
      </div>

      {/* Delivery Breakdown */}
      <div className="glass-card p-6 animate-in">
        <h3 className="text-sm font-semibold text-surface-200 mb-6">Delivery Breakdown</h3>
        {loading ? (
          <div className="flex justify-center py-8">
            <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
          </div>
        ) : (
          <div className="space-y-4">
            {[
              { label: "Delivered", count: stats.totalDelivered, color: "bg-success-500", textColor: "text-success-400" },
              { label: "Failed (retrying)", count: stats.totalFailed, color: "bg-danger-500", textColor: "text-danger-400" },
              { label: "Dead Letter", count: stats.totalDead, color: "bg-surface-200/30", textColor: "text-surface-200/60" },
            ].map((item) => {
              const total = stats.totalDelivered + stats.totalFailed + stats.totalDead;
              const pct = total > 0 ? (item.count / total) * 100 : 0;
              return (
                <div key={item.label}>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-sm text-surface-200">{item.label}</span>
                    <div className="flex items-center gap-3">
                      <span className={`text-sm font-bold tabular-nums ${item.textColor}`}>{item.count}</span>
                      <span className="text-xs text-surface-200/30 w-12 text-right">{pct.toFixed(1)}%</span>
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-800/60 overflow-hidden">
                    <div className={`h-full rounded-full ${item.color} transition-all duration-700`}
                      style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* PostHog Embed */}
      <div className="glass-card p-6 animate-in">
        <h3 className="text-sm font-semibold text-surface-200 mb-4">PostHog Delivery Funnel</h3>
        {posthogDashboardId ? (
          <div className="rounded-xl overflow-hidden border border-white/[0.06]">
            <iframe
              src={`${posthogHost}/embedded/${posthogDashboardId}`}
              className="w-full h-[600px] bg-surface-900"
              title="PostHog Delivery Funnel"
              allow="fullscreen"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center py-12 text-surface-200/40">
            <svg className="w-12 h-12 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
            </svg>
            <p className="text-sm">PostHog dashboard not configured</p>
            <p className="text-xs mt-1">Set <code className="font-mono text-brand-400">NEXT_PUBLIC_POSTHOG_DASHBOARD_ID</code> to enable.</p>
          </div>
        )}
      </div>
    </div>
  );
}
