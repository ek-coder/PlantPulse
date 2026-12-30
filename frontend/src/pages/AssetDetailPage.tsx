import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Info } from 'lucide-react';
import { api } from '@/services/api';
import { useWorkspace } from '@/context/WorkspaceContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Timeline, TimelineEntry } from '@/components/ui/Timeline';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatDuration, formatTimestamp } from '@/utils/format';

interface AssetDetailPayload {
  id: string;
  plant_id: string;
  plant_code: string;
  plant_name: string;
  asset_code: string;
  name: string;
  category: string;
  criticality: string;
  maintenance_state: string;
  active_work_orders: number;
  total_work_orders: number;
  duration_stats: {
    completed_count: number;
    avg_seconds: number | null;
    min_seconds: number | null;
    max_seconds: number | null;
  };
  work_orders: Array<{
    id: string;
    work_order_code: string;
    status: string;
    opened_at?: string;
    closed_at?: string;
    duration_seconds?: number;
    lifecycle_quality: string;
  }>;
  data_quality_issues: Array<{
    id: string;
    issue_type: string;
    severity: string;
    source_event_id?: string;
    description: string;
    review_status: string;
  }>;
}

export function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { displayTimezone } = useWorkspace();

  const assetQ = useQuery({
    queryKey: ['asset-detail', id],
    queryFn: () => api.get<AssetDetailPayload>(`/assets/${id}`),
    enabled: Boolean(id),
  });

  const timelineQ = useQuery({
    queryKey: ['asset-timeline', id],
    queryFn: () => api.get<{ items: TimelineEntry[] }>(`/assets/${id}/timeline`),
    enabled: Boolean(id),
  });

  if (assetQ.isLoading) return <LoadingSkeleton rows={8} />;
  if (assetQ.error) return <ErrorState message={(assetQ.error as Error).message} onRetry={() => assetQ.refetch()} />;
  const a = assetQ.data;
  if (!a) return null;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/assets"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Asset Inventory
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold text-slate-900 dark:text-white font-mono-tech">
                {a.asset_code}
              </h1>
              <StatusBadge status={a.maintenance_state} />
              <StatusBadge status={a.criticality} />
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {a.name} · {a.category} · Plant: {a.plant_name} ({a.plant_code})
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/60 dark:bg-blue-950/20 px-4 py-2.5 text-xs text-blue-800 dark:text-blue-200">
        <Info className="h-4 w-4 shrink-0" />
        <span>
          Chronological timeline below is ordered by <strong>event occurrence timestamp (occurred_at)</strong>.
          Open or closed maintenance work orders indicate maintenance lifecycle tracking and do not independently assert physical operating state.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Completed Lifecycles</div>
          <div className="mt-1 text-xl font-bold">{a.duration_stats.completed_count}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Avg Maintenance Duration</div>
          <div className="mt-1 text-xl font-bold">{formatDuration(a.duration_stats.avg_seconds ? Math.round(a.duration_stats.avg_seconds) : null)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Min Duration</div>
          <div className="mt-1 text-xl font-bold">{formatDuration(a.duration_stats.min_seconds)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Max Duration</div>
          <div className="mt-1 text-xl font-bold">{formatDuration(a.duration_stats.max_seconds)}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold mb-4">Operational Event Timeline (by occurred_at)</h2>
          {timelineQ.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : !timelineQ.data?.items.length ? (
            <EmptyState title="No events" description="No maintenance events recorded for this asset." />
          ) : (
            <Timeline items={timelineQ.data.items} timezone={displayTimezone} />
          )}
        </div>

        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h2 className="text-sm font-semibold mb-3">Work Orders ({a.work_orders.length})</h2>
            {a.work_orders.length === 0 ? (
              <EmptyState title="No work orders" description="No work orders linked to this asset." />
            ) : (
              <div className="space-y-2.5">
                {a.work_orders.map((w) => (
                  <div
                    key={w.id}
                    onClick={() => navigate(`/work-orders?wo=${w.id}`)}
                    className="rounded-lg border border-slate-100 dark:border-slate-800 p-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tech font-semibold">{w.work_order_code}</span>
                      <StatusBadge status={w.status} />
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      Opened: {formatTimestamp(w.opened_at, displayTimezone)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Duration: {formatDuration(w.duration_seconds)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h2 className="text-sm font-semibold mb-3">Data Quality Issues ({a.data_quality_issues.length})</h2>
            {a.data_quality_issues.length === 0 ? (
              <EmptyState title="No issues" description="No anomalies detected for this asset." />
            ) : (
              <div className="space-y-2">
                {a.data_quality_issues.map((dq) => (
                  <div key={dq.id} className="rounded-lg border border-slate-100 dark:border-slate-800 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tech font-semibold">{dq.source_event_id} · {dq.issue_type}</span>
                      <StatusBadge status={dq.severity} />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">{dq.description}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
