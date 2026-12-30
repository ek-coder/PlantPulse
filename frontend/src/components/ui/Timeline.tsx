import React from 'react';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatTimestamp } from '@/utils/format';

export interface TimelineEntry {
  id: string;
  source_event_id: string;
  work_order_code: string;
  event_type: string;
  occurred_at: string;
  received_at: string;
  processing_status: string;
  is_delayed?: boolean;
  is_out_of_order?: boolean;
  lifecycle_flag?: string | null;
}

export function Timeline({ items, timezone = 'UTC' }: { items: TimelineEntry[]; timezone?: string }) {
  return (
    <ol className="relative border-l border-slate-200 dark:border-slate-700 ml-3 space-y-5">
      {items.map((item) => {
        const isOpen = item.event_type === 'OPEN';
        return (
          <li key={item.id} className="ml-6">
            <span
              className={`absolute -left-2.5 flex h-5 w-5 items-center justify-center rounded-full ring-4 ring-white dark:ring-slate-900 ${
                item.processing_status === 'CONFLICT_QUARANTINED'
                  ? 'bg-red-500'
                  : isOpen
                  ? 'bg-blue-600'
                  : 'bg-emerald-500'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-white" />
            </span>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono-tech text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {item.source_event_id}
                  </span>
                  <StatusBadge status={item.event_type} />
                  <StatusBadge status={item.processing_status} />
                  {item.is_delayed && <StatusBadge status="DELAYED" />}
                  {item.is_out_of_order && <StatusBadge status="OUT_OF_ORDER" />}
                </div>
                <span className="font-mono-tech text-xs text-slate-500 dark:text-slate-400">
                  WO: {item.work_order_code}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <div>
                  <span className="font-medium text-slate-700 dark:text-slate-300">Occurred:</span>{' '}
                  {formatTimestamp(item.occurred_at, timezone)}
                </div>
                <div>
                  <span className="font-medium text-slate-700 dark:text-slate-300">Received:</span>{' '}
                  {formatTimestamp(item.received_at, timezone)}
                </div>
              </div>
              {item.lifecycle_flag && (
                <p className="mt-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Lifecycle Flag: {item.lifecycle_flag}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
