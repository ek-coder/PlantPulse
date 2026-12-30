import React from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { AlertItem } from '@/types';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatTimestamp } from '@/utils/format';

interface AlertCardProps {
  alert: AlertItem;
  timezone?: string;
  onAcknowledge?: (id: string) => void;
  onNavigate?: (alert: AlertItem) => void;
  canAcknowledge?: boolean;
}

export function AlertCard({
  alert,
  timezone = 'UTC',
  onAcknowledge,
  onNavigate,
  canAcknowledge = false,
}: AlertCardProps) {
  const icon =
    alert.severity === 'CRITICAL' ? (
      <ShieldAlert className="h-4 w-4 text-red-500 shrink-0" />
    ) : alert.severity === 'WARNING' ? (
      <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
    ) : (
      <Info className="h-4 w-4 text-blue-500 shrink-0" />
    );

  return (
    <div
      className={`rounded-xl border p-3.5 transition-colors ${
        alert.is_read
          ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
          : 'border-blue-200 dark:border-blue-900/60 bg-blue-50/30 dark:bg-blue-950/20'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="mt-0.5">{icon}</div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {alert.title}
              </span>
              <StatusBadge status={alert.severity} />
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {alert.plant_name}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {alert.message}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              <span>{formatTimestamp(alert.created_at, timezone)}</span>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate(alert)}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Inspect record →
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="shrink-0">
          {alert.acknowledged_at ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/50 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3 w-3" /> Ack
            </span>
          ) : (
            canAcknowledge &&
            onAcknowledge && (
              <button
                type="button"
                onClick={() => onAcknowledge(alert.id)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
              >
                Acknowledge
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
