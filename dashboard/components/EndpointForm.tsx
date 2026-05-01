"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { z } from "zod";

const EndpointSchema = z.object({
  url: z
    .string()
    .url("Must be a valid URL")
    .startsWith("https://", "URL must use HTTPS"),
  secret: z.string().min(16, "Secret must be at least 16 characters"),
  event_types: z
    .array(z.string())
    .min(1, "Select at least one event type"),
  active: z.boolean(),
});

type EndpointFormData = z.infer<typeof EndpointSchema>;

const COMMON_EVENT_TYPES = [
  "order.created",
  "order.updated",
  "order.cancelled",
  "payment.completed",
  "payment.failed",
  "user.created",
  "user.updated",
  "invoice.generated",
  "subscription.renewed",
  "subscription.cancelled",
];

interface EndpointFormProps {
  onSuccess?: () => void;
}

export default function EndpointForm({ onSuccess }: EndpointFormProps) {
  const [formData, setFormData] = useState<EndpointFormData>({
    url: "",
    secret: "",
    event_types: [],
    active: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [customEventType, setCustomEventType] = useState("");

  function generateSecret() {
    const array = new Uint8Array(32);
    crypto.getRandomValues(array);
    const secret = Array.from(array)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    setFormData((prev) => ({ ...prev, secret }));
  }

  function toggleEventType(type: string) {
    setFormData((prev) => ({
      ...prev,
      event_types: prev.event_types.includes(type)
        ? prev.event_types.filter((t) => t !== type)
        : [...prev.event_types, type],
    }));
  }

  function addCustomEventType() {
    if (customEventType && !formData.event_types.includes(customEventType)) {
      setFormData((prev) => ({
        ...prev,
        event_types: [...prev.event_types, customEventType],
      }));
      setCustomEventType("");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});

    const result = EndpointSchema.safeParse(formData);
    if (!result.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        const key = issue.path[0]?.toString() ?? "form";
        fieldErrors[key] = issue.message;
      }
      setErrors(fieldErrors);
      return;
    }

    setSubmitting(true);

    const { error } = await supabase.from("endpoints").insert({
      url: formData.url,
      secret: formData.secret,
      event_types: formData.event_types,
      active: formData.active,
    });

    setSubmitting(false);

    if (error) {
      setErrors({ form: error.message });
      return;
    }

    // Reset form
    setFormData({ url: "", secret: "", event_types: [], active: true });
    onSuccess?.();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* URL */}
      <div>
        <label className="block text-xs font-semibold text-surface-200/60 uppercase tracking-wider mb-2">
          Endpoint URL
        </label>
        <input
          type="url"
          className="input-field"
          placeholder="https://api.example.com/webhooks"
          value={formData.url}
          onChange={(e) =>
            setFormData((prev) => ({ ...prev, url: e.target.value }))
          }
        />
        {errors.url && (
          <p className="mt-1.5 text-xs text-danger-400">{errors.url}</p>
        )}
      </div>

      {/* Secret */}
      <div>
        <label className="block text-xs font-semibold text-surface-200/60 uppercase tracking-wider mb-2">
          Signing Secret
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            className="input-field font-mono text-xs"
            placeholder="Minimum 16 characters"
            value={formData.secret}
            onChange={(e) =>
              setFormData((prev) => ({ ...prev, secret: e.target.value }))
            }
          />
          <button
            type="button"
            onClick={generateSecret}
            className="btn-secondary whitespace-nowrap text-xs"
          >
            Generate
          </button>
        </div>
        {errors.secret && (
          <p className="mt-1.5 text-xs text-danger-400">{errors.secret}</p>
        )}
      </div>

      {/* Event Types */}
      <div>
        <label className="block text-xs font-semibold text-surface-200/60 uppercase tracking-wider mb-2">
          Event Types
        </label>
        <div className="flex flex-wrap gap-2 mb-3">
          {COMMON_EVENT_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => toggleEventType(type)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                formData.event_types.includes(type)
                  ? "bg-brand-500/20 text-brand-400 border border-brand-500/30"
                  : "bg-surface-800/40 text-surface-200/50 border border-surface-700/30 hover:border-surface-600/50"
              }`}
            >
              {type}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            className="input-field text-xs"
            placeholder="Add custom event type…"
            value={customEventType}
            onChange={(e) => setCustomEventType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustomEventType();
              }
            }}
          />
          <button
            type="button"
            onClick={addCustomEventType}
            className="btn-secondary text-xs"
          >
            Add
          </button>
        </div>
        {errors.event_types && (
          <p className="mt-1.5 text-xs text-danger-400">
            {errors.event_types}
          </p>
        )}
      </div>

      {/* Active toggle */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() =>
            setFormData((prev) => ({ ...prev, active: !prev.active }))
          }
          className={`relative w-11 h-6 rounded-full transition-colors duration-200 ${
            formData.active ? "bg-brand-600" : "bg-surface-700"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-md transition-transform duration-200 ${
              formData.active ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </button>
        <span className="text-sm text-surface-200">
          {formData.active ? "Active" : "Inactive"}
        </span>
      </div>

      {/* Submit */}
      {errors.form && (
        <div className="p-3 rounded-xl bg-danger-500/10 border border-danger-500/20 text-sm text-danger-400">
          {errors.form}
        </div>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="btn-primary w-full"
      >
        {submitting ? (
          <>
            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            Creating…
          </>
        ) : (
          <>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Create Endpoint
          </>
        )}
      </button>
    </form>
  );
}
