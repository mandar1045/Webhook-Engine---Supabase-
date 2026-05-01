interface StatusBadgeProps {
  status: "pending" | "attempting" | "delivered" | "failed" | "dead";
}

const statusConfig: Record<
  StatusBadgeProps["status"],
  { className: string; label: string; dot: string }
> = {
  pending: {
    className: "badge-pending",
    label: "Pending",
    dot: "bg-warning-400",
  },
  attempting: {
    className: "badge-attempting",
    label: "Attempting",
    dot: "bg-brand-400",
  },
  delivered: {
    className: "badge-delivered",
    label: "Delivered",
    dot: "bg-success-400",
  },
  failed: {
    className: "badge-failed",
    label: "Failed",
    dot: "bg-danger-400",
  },
  dead: {
    className: "badge-dead",
    label: "Dead Letter",
    dot: "bg-surface-200/40",
  },
};

export default function StatusBadge({ status }: StatusBadgeProps) {
  const config = statusConfig[status];

  return (
    <span className={config.className}>
      <span
        className={`w-1.5 h-1.5 rounded-full ${config.dot} ${
          status === "attempting" ? "animate-pulse" : ""
        }`}
      />
      {config.label}
    </span>
  );
}
