import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Building2,
  CheckCircle2,
  ClipboardList,
  Cpu,
  Download,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ColumnDef } from '@tanstack/react-table';
import { api, buildQuery } from '@/services/api';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useAuth } from '@/context/AuthContext';
import { AlertItem, EventItem } from '@/types';
import { MetricCard } from '@/components/dashboard/MetricCard';
import { ChartCard } from '@/components/charts/ChartCard';
import { DataTable } from '@/components/tables/DataTable';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { DateRangePicker } from '@/components/ui/DateRangePicker';
import { AlertCard } from '@/components/ui/AlertCard';
import { CardSkeletonGrid, LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatTimestamp, exportArrayToCsv } from '@/utils/format';

interface OverviewStats {
  total_plants: number;
  monitored_assets: number;
  active_work_orders: number;
  completed_work_orders: number;
  incomplete_work_orders: number;
  conflict_work_orders: number;
  total_work_orders: number;
  total_events: number;
  data_quality_score: number;
  quality_numerator: number;
  quality_denominator: number;
  comparisons: { total_events_pct?: number };
  sparklines: {
    events: Array<{ label: string; value: number }>;
    open_events: Array<{ label: string; value: number }>;
    close_events: Array<{ label: string; value: number }>;
  };
  last_updated_at: string;
}

const DONUT_COLORS: Record<string, string> = {
  OPEN: '#2563EB',
  CLOSED: '#10B981',
  INCOMPLETE: '#F59E0B',
  CONFLICT: '#EF4444',
};

export function OverviewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { selectedPlantId, dateFrom, dateTo, displayTimezone } = useWorkspace();

  const [granularity, setGranularity] = useState<'hour' | 'day' | 'week' | 'month'>('hour');
  const [showOpenSeries, setShowOpenSeries] = useState(true);
  const [showCloseSeries, setShowCloseSeries] = useState(true);
  const [showTotalSeries, setShowTotalSeries] = useState(true);
  const [plantMetric, setPlantMetric] = useState<'total_work_orders' | 'open_work_orders' | 'closed_work_orders' | 'total_events'>('total_work_orders');
  const [assetMetric, setAssetMetric] = useState<'event_count' | 'work_order_count' | 'active_work_orders' | 'completed_work_orders'>('event_count');
  const [feedSearch, setFeedSearch] = useState('');

  const qs = buildQuery({
    plant_id: selectedPlantId || undefined,
    date_from: dateFrom ? new Date(dateFrom).toISOString() : undefined,
    date_to: dateTo ? new Date(dateTo).toISOString() : undefined,
  });

  const overviewQ = useQuery({
    queryKey: ['dashboard-overview', selectedPlantId, dateFrom, dateTo],
    queryFn: () => api.get<OverviewStats>(`/dashboard/overview${qs}`),
  });

  const activityQ = useQuery({
    queryKey: ['dashboard-activity', selectedPlantId, granularity, dateFrom, dateTo],
    queryFn: () =>
      api.get<{ items: Array<{ bucket: string; open: number; close: number; total: number }> }>(
        `/dashboard/activity${buildQuery({
          plant_id: selectedPlantId || undefined,
          granularity,
          date_from: dateFrom ? new Date(dateFrom).toISOString() : undefined,
          date_to: dateTo ? new Date(dateTo).toISOString() : undefined,
        })}`
      ),
  });

  const plantCompQ = useQuery({
    queryKey: ['dashboard-plant-comparison'],
    queryFn: () =>
      api.get<{
        items: Array<{
          plant_id: string;
          plant_code: string;
          plant_name: string;
          total_work_orders: number;
          open_work_orders: number;
          closed_work_orders: number;
          total_events: number;
        }>;
      }>('/dashboard/plant-comparison'),
  });

  const topAssetsQ = useQuery({
    queryKey: ['dashboard-top-assets', selectedPlantId, assetMetric],
    queryFn: () =>
      api.get<{
        items: Array<{
          asset_id: string;
          asset_code: string;
          label: string;
          value: number;
        }>;
      }>(`/dashboard/top-assets${buildQuery({ plant_id: selectedPlantId || undefined, metric: assetMetric })}`),
  });

  const recentEventsQ = useQuery({
    queryKey: ['dashboard-recent-events', selectedPlantId],
    queryFn: () =>
      api.get<{ items: EventItem[] }>(
        `/dashboard/recent-events${buildQuery({ plant_id: selectedPlantId || undefined, limit: 20 })}`
      ),
  });

  const alertsQ = useQuery({
    queryKey: ['dashboard-alerts', selectedPlantId],
    queryFn: () =>
      api.get<{ items: AlertItem[] }>(
        `/alerts${buildQuery({ plant_id: selectedPlantId || undefined, page_size: 6 })}`
      ),
  });

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ['dashboard-overview'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-activity'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-plant-comparison'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-top-assets'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-recent-events'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-alerts'] });
  };

  const handleExportOverview = () => {
    if (!overviewQ.data) return;
    const o = overviewQ.data;
    exportArrayToCsv(
      'plantpulse-operations-overview.csv',
      ['Metric', 'Value'],
      [
        ['Total Plants', o.total_plants],
        ['Monitored Assets', o.monitored_assets],
        ['Active Work Orders', o.active_work_orders],
        ['Completed Work Orders', o.completed_work_orders],
        ['Incomplete/Conflict Work Orders', o.incomplete_work_orders + o.conflict_work_orders],
        ['Total Valid Events', o.total_events],
        ['Data Quality Score (%)', o.data_quality_score],
        ['Last Updated', o.last_updated_at],
      ]
    );
  };

  const filteredEvents = useMemo(() => {
    const list = recentEventsQ.data?.items || [];
    if (!feedSearch.trim()) return list;
    const q = feedSearch.toLowerCase();
    return list.filter(
      (e) =>
        (e.source_event_id || '').toLowerCase().includes(q) ||
        (e.asset_code || '').toLowerCase().includes(q) ||
        (e.work_order_code || '').toLowerCase().includes(q) ||
        e.plant_name.toLowerCase().includes(q)
    );
  }, [recentEventsQ.data, feedSearch]);

  const eventColumns: ColumnDef<EventItem, unknown>[] = [
    {
      accessorKey: 'source_event_id',
      header: 'Event ID',
      cell: ({ row }) => (
        <span className="font-mono-tech font-semibold text-slate-900 dark:text-slate-100">
          {row.original.source_event_id || '—'}
        </span>
      ),
    },
    { accessorKey: 'plant_name', header: 'Plant' },
    {
      accessorKey: 'asset_code',
      header: 'Asset',
      cell: ({ row }) => <span className="font-mono-tech">{row.original.asset_code || '—'}</span>,
    },
    {
      accessorKey: 'work_order_code',
      header: 'Work Order',
      cell: ({ row }) => <span className="font-mono-tech">{row.original.work_order_code || '—'}</span>,
    },
    {
      accessorKey: 'event_type',
      header: 'Type',
      cell: ({ row }) => <StatusBadge status={row.original.event_type || 'UNKNOWN'} />,
    },
    {
      accessorKey: 'occurred_at',
      header: 'Occurred At',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          {formatTimestamp(row.original.occurred_at, displayTimezone)}
        </span>
      ),
    },
    {
      accessorKey: 'received_at',
      header: 'Received At',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          {formatTimestamp(row.original.received_at, displayTimezone)}
        </span>
      ),
    },
    {
      accessorKey: 'processing_status',
      header: 'Status',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <StatusBadge status={row.original.processing_status} />
          {row.original.is_delayed && <StatusBadge status="DELAYED" />}
        </div>
      ),
    },
  ];

  const ov = overviewQ.data;
  const woDonutData = ov
    ? [
        { name: 'Open', status: 'OPEN', value: ov.active_work_orders },
        { name: 'Closed', status: 'CLOSED', value: ov.completed_work_orders },
        { name: 'Incomplete / Conflict', status: 'INCOMPLETE', value: ov.incomplete_work_orders + ov.conflict_work_orders },
      ].filter((d) => d.value > 0)
    : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Operations Overview
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Monitor maintenance activity, asset health and operational performance across your plants.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="md:hidden">
            <PlantSelector />
          </div>
          <div className="xl:hidden">
            <DateRangePicker />
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${overviewQ.isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportOverview}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export Report
          </button>
        </div>
      </div>

      {ov && (
        <div className="text-[11px] text-slate-400 flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          Last telemetry update: {formatTimestamp(ov.last_updated_at, displayTimezone)}
        </div>
      )}

      {/* 6 KPI Cards */}
      {overviewQ.isLoading ? (
        <CardSkeletonGrid count={6} />
      ) : overviewQ.error ? (
        <ErrorState message={(overviewQ.error as Error).message} onRetry={() => overviewQ.refetch()} />
      ) : ov ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <MetricCard
            title="Total Plants"
            value={ov.total_plants}
            description="Registered accessible plants"
            icon={<Building2 className="h-4 w-4 text-blue-600" />}
            onClick={() => navigate('/plants')}
          />
          <MetricCard
            title="Monitored Assets"
            value={ov.monitored_assets}
            description="Plant-scoped unique assets"
            icon={<Cpu className="h-4 w-4 text-indigo-600" />}
            onClick={() => navigate('/assets')}
          />
          <MetricCard
            title="Active Work Orders"
            value={ov.active_work_orders}
            description="Currently in OPEN state"
            icon={<ClipboardList className="h-4 w-4 text-blue-600" />}
            sparkline={ov.sparklines.open_events}
            accentColor="#2563EB"
            onClick={() => navigate('/work-orders?status=OPEN')}
          />
          <MetricCard
            title="Completed Work Orders"
            value={ov.completed_work_orders}
            description="Closed lifecycle records"
            icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />}
            sparkline={ov.sparklines.close_events}
            accentColor="#10B981"
            onClick={() => navigate('/work-orders?status=CLOSED')}
          />
          <MetricCard
            title="Total Events"
            value={ov.total_events}
            description="Valid, deduplicated events"
            icon={<Activity className="h-4 w-4 text-blue-600" />}
            sparkline={ov.sparklines.events}
            deltaPct={ov.comparisons.total_events_pct}
            onClick={() => navigate('/events')}
          />
          <MetricCard
            title="Data Quality Score"
            value={`${ov.data_quality_score}%`}
            description={`${ov.quality_numerator} of ${ov.quality_denominator} records accepted`}
            tooltip="Percentage of ingested raw records passing validation without duplication or identifier conflict."
            icon={<ShieldCheck className="h-4 w-4 text-emerald-600" />}
            onClick={() => navigate('/data-quality')}
          />
        </div>
      ) : null}

      {/* Main Charts Row 1: Activity Trend + Work Order Distribution */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCard
          className="lg:col-span-2"
          title="Maintenance Activity Trend"
          subtitle="OPEN and CLOSE event volume by occurrence timestamp"
          tooltip="Aggregates accepted, deduplicated canonical events by occurred_at."
          actions={
            <div className="flex items-center gap-1.5 flex-wrap">
              {(['hour', 'day', 'week', 'month'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularity(g)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium capitalize cursor-pointer ${
                    granularity === g
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {g}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowOpenSeries((v) => !v)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  showOpenSeries ? 'border-blue-500 text-blue-600' : 'border-slate-200 text-slate-400'
                }`}
              >
                OPEN
              </button>
              <button
                type="button"
                onClick={() => setShowCloseSeries((v) => !v)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  showCloseSeries ? 'border-emerald-500 text-emerald-600' : 'border-slate-200 text-slate-400'
                }`}
              >
                CLOSE
              </button>
              <button
                type="button"
                onClick={() => setShowTotalSeries((v) => !v)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  showTotalSeries ? 'border-slate-500 text-slate-700 dark:text-slate-200' : 'border-slate-200 text-slate-400'
                }`}
              >
                Total
              </button>
            </div>
          }
        >
          {activityQ.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : !activityQ.data?.items.length ? (
            <EmptyState title="No event activity" description="No maintenance events match the current filter." />
          ) : (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={activityQ.data.items}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  {showTotalSeries && (
                    <Area type="monotone" dataKey="total" name="Total Events" stroke="#64748B" fill="#64748B" fillOpacity={0.08} strokeWidth={2} isAnimationActive={false} />
                  )}
                  {showOpenSeries && (
                    <Area type="monotone" dataKey="open" name="OPEN Events" stroke="#2563EB" fill="#2563EB" fillOpacity={0.18} strokeWidth={2} isAnimationActive={false} />
                  )}
                  {showCloseSeries && (
                    <Area type="monotone" dataKey="close" name="CLOSE Events" stroke="#10B981" fill="#10B981" fillOpacity={0.18} strokeWidth={2} isAnimationActive={false} />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>

        <ChartCard
          title="Work Order Status Distribution"
          subtitle="Click any slice to inspect filtered work orders"
        >
          {overviewQ.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : woDonutData.length === 0 ? (
            <EmptyState title="No work orders" description="Import events to reconstruct work order lifecycles." />
          ) : (
            <div className="relative h-72">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={woDonutData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={62}
                    outerRadius={92}
                    paddingAngle={3}
                    isAnimationActive={false}
                    onClick={(entry) => navigate(`/work-orders?status=${entry.status}`)}
                    className="cursor-pointer"
                  >
                    {woDonutData.map((entry) => (
                      <Cell key={entry.name} fill={DONUT_COLORS[entry.status] || '#64748B'} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-7">
                <span className="text-2xl font-bold text-slate-900 dark:text-white">
                  {ov?.total_work_orders || 0}
                </span>
                <span className="text-[11px] text-slate-500">Work Orders</span>
              </div>
            </div>
          )}
        </ChartCard>
      </div>

      {/* Main Charts Row 2: Plant Comparison + Top Assets */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title="Plant Performance Comparison"
          subtitle="Compare operational volume across accessible plants"
          actions={
            <select
              aria-label="Plant comparison metric"
              value={plantMetric}
              onChange={(e) => setPlantMetric(e.target.value as typeof plantMetric)}
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
            >
              <option value="total_work_orders">Total Work Orders</option>
              <option value="open_work_orders">Open Work Orders</option>
              <option value="closed_work_orders">Closed Work Orders</option>
              <option value="total_events">Total Events</option>
            </select>
          }
        >
          {plantCompQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !plantCompQ.data?.items.length ? (
            <EmptyState title="No plants available" description="No accessible plants configured." />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={plantCompQ.data.items} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="plant_name" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey={plantMetric} name="Count" fill="#2563EB" radius={[0, 6, 6, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>

        <ChartCard
          title="Asset Maintenance Activity"
          subtitle="Highest maintenance activity by asset"
          actions={
            <select
              aria-label="Asset activity metric"
              value={assetMetric}
              onChange={(e) => setAssetMetric(e.target.value as typeof assetMetric)}
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
            >
              <option value="event_count">Event Count</option>
              <option value="work_order_count">Work Order Count</option>
              <option value="active_work_orders">Active Work Orders</option>
              <option value="completed_work_orders">Completed Work Orders</option>
            </select>
          }
        >
          {topAssetsQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !topAssetsQ.data?.items.length ? (
            <EmptyState title="No asset activity" description="Import maintenance events to populate asset metrics." />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topAssetsQ.data.items} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar
                    dataKey="value"
                    name="Value"
                    fill="#10B981"
                    radius={[0, 6, 6, 0]}
                    isAnimationActive={false}
                    onClick={(entry) => navigate(`/assets/${entry.asset_id}`)}
                    className="cursor-pointer"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
      </div>

      {/* Bottom Row: Recent Event Feed + Operational Alerts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Event Feed
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Latest ingested records with deduplication and latency status
              </p>
            </div>
            <input
              type="text"
              value={feedSearch}
              onChange={(e) => setFeedSearch(e.target.value)}
              placeholder="Filter feed..."
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs focus:outline-none"
            />
          </div>
          <DataTable
            data={filteredEvents}
            columns={eventColumns}
            isLoading={recentEventsQ.isLoading}
            onRowClick={(ev) => navigate(`/events?event=${ev.id}`)}
          />
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Operational Alerts
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automated ingestion and lifecycle diagnostics
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/insights')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              All alerts
            </button>
          </div>
          {alertsQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !alertsQ.data?.items.length ? (
            <EmptyState title="All clear" description="No operational alerts detected." />
          ) : (
            <div className="space-y-2.5">
              {alertsQ.data.items.map((al) => (
                <AlertCard
                  key={al.id}
                  alert={al}
                  timezone={displayTimezone}
                  canAcknowledge={user?.role === 'admin' || user?.role === 'manager'}
                  onAcknowledge={async (id) => {
                    await api.patch(`/alerts/${id}/acknowledge`);
                    queryClient.invalidateQueries({ queryKey: ['dashboard-alerts'] });
                  }}
                  onNavigate={() => navigate('/insights')}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
