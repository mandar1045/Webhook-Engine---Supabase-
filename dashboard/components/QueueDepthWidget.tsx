"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface QueueCounts {
  pending: number;
  attempting: number;
  failed: number;
}

export default function QueueDepthWidget() {
  const [counts, setCounts] = useState<QueueCounts>({
    pending: 0,
    attempting: 0,
    failed: 0,
  });
  const [isLive, setIsLive] = useState(false);

  useEffect(() => {
    // Fetch initial counts
    async function fetchCounts() {
      const statuses = ["pending", "attempting", "failed"] as const;
      const newCounts: QueueCounts = { pending: 0, attempting: 0, failed: 0 };

      for (const status of statuses) {
        const { count } = await supabase
          .from("webhook_events")
          .select("*", { count: "exact", head: true })
          .eq("status", status);
        newCounts[status] = count ?? 0;
      }

      setCounts(newCounts);
    }

    fetchCounts();

    // Subscribe to real-time changes on webhook_events
    const channel = supabase
      .channel("queue-depth")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "webhook_events",
        },
        () => {
          // Re-fetch counts on any change
          fetchCounts();
        }
      )
      .subscribe((status) => {
        setIsLive(status === "SUBSCRIBED");
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const totalInQueue = counts.pending + counts.attempting + counts.failed;
  const maxQueue = 100; // visual scale
  const fillPercent = Math.min((totalInQueue / maxQueue) * 100, 100);

  return (
    <div className="glass-card p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-surface-200">
          Queue Depth
        </h3>
        <div className="flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${
              isLive ? "bg-success-400 animate-pulse" : "bg-surface-200/30"
            }`}
          />
          <span className="text-[10px] font-medium text-surface-200/50 uppercase tracking-wider">
            {isLive ? "Live" : "Connecting"}
          </span>
        </div>
      </div>

      {/* Total count */}
      <div className="text-4xl font-bold text-surface-50 mb-4 tabular-nums">
        {totalInQueue}
      </div>

      {/* Progress bar */}
      <div className="w-full h-2 rounded-full bg-surface-800/60 mb-4 overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-700 ease-out"
          style={{
            width: `${fillPercent}%`,
            background:
              fillPercent > 75
                ? "linear-gradient(90deg, #f59e0b, #ef4444)"
                : fillPercent > 40
                ? "linear-gradient(90deg, #5c7cfa, #f59e0b)"
                : "linear-gradient(90deg, #22c55e, #5c7cfa)",
          }}
        />
      </div>

      {/* Breakdown */}
      <div className="grid grid-cols-3 gap-3">
        <div className="text-center">
          <p className="text-lg font-bold text-warning-400 tabular-nums">
            {counts.pending}
          </p>
          <p className="text-[10px] text-surface-200/40 uppercase tracking-wider mt-0.5">
            Pending
          </p>
        </div>
        <div className="text-center">
          <p className="text-lg font-bold text-brand-400 tabular-nums">
            {counts.attempting}
          </p>
          <p className="text-[10px] text-surface-200/40 uppercase tracking-wider mt-0.5">
            In Flight
          </p>
        </div>
        <div className="text-center">
          <p className="text-lg font-bold text-danger-400 tabular-nums">
            {counts.failed}
          </p>
          <p className="text-[10px] text-surface-200/40 uppercase tracking-wider mt-0.5">
            Failed
          </p>
        </div>
      </div>
    </div>
  );
}
