import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Cpu, ClipboardList, Activity, ShieldCheck } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/services/api';
import { useWorkspace } from '@/context/WorkspaceContext';
import { MetricCard } from '@/components/dashboard/MetricCard';
import { ChartCard } from '@/components/charts/ChartCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatTimestamp } from '@/utils/format';

interface PlantDetailPayload {
  id: string;
  plant_code: string;
  name: string;
  description?: string;
  location?: string;
  timezone: string;
  asset_count: number;
  active_work_orders: number;
  completed_work_orders: number;
  total_events: number;
  data_quality_score: number;
  assets: Array<{ id: string; asset_code: string; name: string; category: string; criticality: string }>;
  active_work_orders_list: Array<{
    id: string;
    work_order_code: string;
    asset_code: string;
    status: string;
    opened_at?: string;
    lifecycle_quality: string;
  }>;
  recent_alerts: Array<{ id: string; severity: string; title: string; message: string; created_at: string }>;
  recent_issues: Array<{ id: string; issue_type: string; severity: string; source_event_id?: string; description: string; review_status: string }>;
}

export function PlantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { displayTimezone } = useWorkspace();

  const detailQ = useQuery({
    queryKey: ['plant-detail', id],
    queryFn: () => api.get<PlantDetailPayload>(`/plants/${id}`),
    enabled: Boolean(id),
  });

  const trendQ = useQuery({
    queryKey: ['plant-trend', id],
    queryFn: () =>
      api.get<{ items: Array<{ bucket: string; open: number; close: number }> }>(
        `/dashboard/activity?plant_id=${id}&granularity=hour`
      ),
    enabled: Boolean(id),
  });

  if (detailQ.isLoading) return <LoadingSkeleton rows={8} />;
  if (detailQ.error) return <ErrorState message={(detailQ.error as Error).message} onRetry={() => detailQ.refetch()} />;
  const p = detailQ.data;
  if (!p) return null;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/plants"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to All Plants
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {p.name} <span className="font-mono-tech text-sm font-normal text-slate-500">({p.plant_code})</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {p.location || p.description || `Timezone: ${p.timezone}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate(`/import?plant_id=${p.id}`)}
            className="rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
          >
            Import Plant Events
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard title="Monitored Assets" value={p.asset_count} description="Plant-scoped equipment" icon={<Cpu className="h-4 w-4 text-blue-600" />} />
        <MetricCard title="Active Work Orders" value={p.active_work_orders} description={`${p.completed_work_orders} completed`} icon={<ClipboardList className="h-4 w-4 text-blue-600" />} />
        <MetricCard title="Valid Events" value={p.total_events} description="Deduplicated event stream" icon={<Activity className="h-4 w-4 text-indigo-600" />} />
        <MetricCard title="Data Quality Score" value={`${p.data_quality_score}%`} description="Accepted raw ratio" icon={<ShieldCheck className="h-4 w-4 text-emerald-600" />} />
      </div>

      <ChartCard title="Plant Maintenance Trend" subtitle="Hourly OPEN vs CLOSE event flow">
        {!trendQ.data?.items.length ? (
          <EmptyState title="No trend data" description="No events recorded for this plant yet." />
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendQ.data.items}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="open" name="OPEN" stroke="#2563EB" fill="#2563EB" fillOpacity={0.2} />
                <Area type="monotone" dataKey="close" name="CLOSE" stroke="#10B981" fill="#10B981" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </ChartCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold mb-3">Asset Inventory ({p.assets.length})</h2>
          {p.assets.length === 0 ? (
            <EmptyState title="No assets" description="No assets registered in this plant." />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {p.assets.map((a) => (
                <div
                  key={a.id}
                  onClick={() => navigate(`/assets/${a.id}`)}
                  className="flex items-center justify-between py-2.5 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                >
                  <div>
                    <div className="font-mono-tech text-xs font-semibold">{a.asset_code}</div>
                    <div className="text-[11px] text-slate-500">{a.name} · {a.category}</div>
                  </div>
                  <StatusBadge status={a.criticality} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold mb-3">Active Work Orders ({p.active_work_orders_list.length})</h2>
          {p.active_work_orders_list.length === 0 ? (
            <EmptyState title="No open work orders" description="All work orders in this plant are closed or inactive." />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {p.active_work_orders_list.map((w) => (
                <div
                  key={w.id}
                  onClick={() => navigate(`/work-orders?wo=${w.id}`)}
                  className="flex items-center justify-between py-2.5 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                >
                  <div>
                    <div className="font-mono-tech text-xs font-semibold">{w.work_order_code} · Asset {w.asset_code}</div>
                    <div className="text-[11px] text-slate-500">Opened: {formatTimestamp(w.opened_at, displayTimezone)}</div>
                  </div>
                  <StatusBadge status={w.status} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold mb-3">Data Quality Issues ({p.recent_issues.length})</h2>
          {p.recent_issues.length === 0 ? (
            <EmptyState title="Clean feed" description="No data quality issues detected for this plant." />
          ) : (
            <div className="space-y-2">
              {p.recent_issues.map((dq) => (
                <div key={dq.id} className="rounded-lg border border-slate-100 dark:border-slate-800 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tech font-semibold">{dq.source_event_id || 'N/A'} · {dq.issue_type}</span>
                    <StatusBadge status={dq.severity} />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">{dq.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold mb-3">Recent Plant Alerts ({p.recent_alerts.length})</h2>
          {p.recent_alerts.length === 0 ? (
            <EmptyState title="No recent alerts" description="No operational alerts triggered." />
          ) : (
            <div className="space-y-2">
              {p.recent_alerts.map((al) => (
                <div key={al.id} className="rounded-lg border border-slate-100 dark:border-slate-800 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{al.title}</span>
                    <StatusBadge status={al.severity} />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">{al.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
