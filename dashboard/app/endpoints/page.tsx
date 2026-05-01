"use client";

import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import EndpointForm from "@/components/EndpointForm";

interface Endpoint {
  id: string;
  url: string;
  secret: string;
  event_types: string[];
  active: boolean;
  created_at: string;
}

export default function EndpointsPage() {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchEndpoints = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from("endpoints")
      .select("*")
      .order("created_at", { ascending: false });
    if (data) setEndpoints(data as Endpoint[]);
    setLoading(false);
  }, []);

  useEffect(() => { fetchEndpoints(); }, [fetchEndpoints]);

  async function toggleActive(id: string, current: boolean) {
    await supabase.from("endpoints").update({ active: !current }).eq("id", id);
    fetchEndpoints();
  }

  async function deleteEndpoint(id: string) {
    setDeletingId(id);
    await supabase.from("endpoints").delete().eq("id", id);
    setDeletingId(null);
    fetchEndpoints();
  }

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between animate-in">
        <div>
          <h1 className="text-2xl font-bold text-surface-50">Endpoints</h1>
          <p className="text-sm text-surface-200/50 mt-1">Manage subscriber endpoints for webhook delivery.</p>
        </div>
        <button onClick={() => setShowForm(!showForm)} className={showForm ? "btn-secondary" : "btn-primary"}>
          {showForm ? "Cancel" : "+ New Endpoint"}
        </button>
      </div>

      {showForm && (
        <div className="glass-card p-6 animate-in">
          <h2 className="text-lg font-semibold text-surface-50 mb-4">Create New Endpoint</h2>
          <EndpointForm onSuccess={() => { setShowForm(false); fetchEndpoints(); }} />
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-20">
          <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        </div>
      ) : endpoints.length === 0 ? (
        <div className="glass-card flex flex-col items-center py-16 animate-in">
          <p className="text-lg font-semibold text-surface-200/60">No endpoints yet</p>
          <p className="text-sm text-surface-200/30 mt-1">Create your first endpoint to start receiving webhooks.</p>
          <button onClick={() => setShowForm(true)} className="btn-primary mt-6">Create Endpoint</button>
        </div>
      ) : (
        <div className="grid gap-4 animate-in">
          {endpoints.map((ep) => (
            <div key={ep.id} className={`glass-card p-5 ${!ep.active ? "opacity-60" : ""}`}>
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-3 mb-3">
                    <span className={`w-2 h-2 rounded-full ${ep.active ? "bg-success-400" : "bg-surface-200/30"}`} />
                    <span className="font-mono text-sm text-surface-50 truncate">{ep.url}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {ep.event_types.map((t) => (
                      <span key={t} className="px-2 py-0.5 rounded-md bg-brand-500/10 text-brand-400 text-[10px] font-medium border border-brand-500/15">{t}</span>
                    ))}
                  </div>
                  <div className="flex items-center gap-4 text-xs text-surface-200/30">
                    <span className="font-mono">ID: {ep.id.slice(0, 8)}…</span>
                    <span>Created {new Date(ep.created_at).toLocaleDateString()}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => toggleActive(ep.id, ep.active)}
                    className={`relative w-10 h-5 rounded-full transition-colors ${ep.active ? "bg-brand-600" : "bg-surface-700"}`}>
                    <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${ep.active ? "translate-x-5" : ""}`} />
                  </button>
                  <button onClick={() => deleteEndpoint(ep.id)} disabled={deletingId === ep.id}
                    className="p-2 rounded-lg text-surface-200/30 hover:text-danger-400 hover:bg-danger-500/10 transition-all">
                    {deletingId === ep.id ? (
                      <div className="w-4 h-4 border-2 border-danger-500/30 border-t-danger-500 rounded-full animate-spin" />
                    ) : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
