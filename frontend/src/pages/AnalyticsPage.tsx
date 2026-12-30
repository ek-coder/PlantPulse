import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, buildQuery } from '@/services/api';
import { useWorkspace } from '@/context/WorkspaceContext';
import { ChartCard } from '@/components/charts/ChartCard';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { ExportMenu } from '@/components/ui/ExportMenu';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { exportArrayToCsv, formatDuration } from '@/utils/format';

const STATUS_COLORS: Record<string, string> = {
  OPEN: '#2563EB',
  CLOSED: '#10B981',
  INCOMPLETE: '#F59E0B',
  CONFLICT: '#EF4444',
};

export function AnalyticsPage() {
  const { selectedPlantId } = useWorkspace();
  const [plantFilter, setPlantFilter] = useState(selectedPlantId);
  const [granularity, setGranularity] = useState<'hour' | 'day' | 'week' | 'month'>('hour');
  const [rankMetric, setRankMetric] = useState<'work_order_count' | 'event_count' | 'open_work_orders' | 'duration_seconds'>('work_order_count');

  const effectivePlant = plantFilter || selectedPlantId;
  const pqs = buildQuery({ plant_id: effectivePlant || undefined });

  const volQ = useQuery({
    queryKey: ['an-vol', effectivePlant, granularity],
    queryFn: () =>
      api.get<{ items: Array<{ bucket: string; total: number; open: number; close: number }> }>(
        `/analytics/event-volume${buildQuery({ plant_id: effectivePlant || undefined, granularity })}`
      ),
  });
  const woStatusQ = useQuery({
    queryKey: ['an-wo-status', effectivePlant],
    queryFn: () =>
      api.get<{ total: number; items: Array<{ status: string; label: string; count: number }> }>(
        `/analytics/work-order-status${pqs}`
      ),
  });
  const plantCompQ = useQuery({
    queryKey: ['an-plant-comp'],
    queryFn: () =>
      api.get<{
        items: Array<{
          plant_name: string;
          total_events: number;
          active_work_orders: number;
          closed_work_orders: number;
          data_quality_issues: number;
        }>;
      }>('/analytics/plant-comparison'),
  });
  const assetRankQ = useQuery({
    queryKey: ['an-asset-rank', effectivePlant, rankMetric],
    queryFn: () =>
      api.get<{ items: Array<{ label: string; value: number }> }>(
        `/analytics/asset-ranking${buildQuery({ plant_id: effectivePlant || undefined, metric: rankMetric })}`
      ),
  });
  const durQ = useQuery({
    queryKey: ['an-dur', effectivePlant],
    queryFn: () =>
      api.get<{
        stats: { count: number; avg_seconds: number; median_seconds: number; min_seconds: number; max_seconds: number } | null;
        bins: Array<{ range: string; count: number }>;
      }>(`/analytics/duration-distribution${pqs}`),
  });
  const delayQ = useQuery({
    queryKey: ['an-delay', effectivePlant],
    queryFn: () =>
      api.get<{
        summary: { total_events: number; delayed_count: number; avg_seconds: number; median_seconds: number; p95_seconds: number; max_seconds: number } | null;
        by_plant: Array<{ plant_name: string; median_seconds: number; p95_seconds: number; max_seconds: number; avg_seconds: number; delayed_count: number }>;
        bins: Array<{ range: string; count: number }>;
      }>(`/analytics/event-delay${pqs}`),
  });
  const heatQ = useQuery({
    queryKey: ['an-heat', effectivePlant],
    queryFn: () =>
      api.get<{ items: Array<{ day: string; hour: number; count: number }> }>(
        `/analytics/activity-heatmap${pqs}`
      ),
  });
  const dqTrendQ = useQuery({
    queryKey: ['an-dq-trend', effectivePlant],
    queryFn: () =>
      api.get<{ items: Array<{ bucket: string; valid: number; duplicate: number; conflict: number; invalid: number }> }>(
        `/analytics/data-quality-trend${pqs}`
      ),
  });
  const funnelQ = useQuery({
    queryKey: ['an-funnel', effectivePlant],
    queryFn: () =>
      api.get<{ stages: Array<{ stage: string; count: number }> }>(
        `/analytics/lifecycle-funnel${pqs}`
      ),
  });
  const ganttQ = useQuery({
    queryKey: ['an-gantt', effectivePlant],
    queryFn: () =>
      api.get<{
        items: Array<{
          asset_label: string;
          work_order_code: string;
          status: string;
          opened_at?: string;
          closed_at?: string;
          duration_seconds?: number;
        }>;
      }>(`/analytics/asset-timeline${pqs}`),
  });

  const handleExportAnalytics = () => {
    exportArrayToCsv(
      'plantpulse-analytics-summary.csv',
      ['Bucket', 'Total Events', 'OPEN', 'CLOSE'],
      (volQ.data?.items || []).map((r) => [r.bucket, r.total, r.open, r.close])
    );
  };

  // Compute Gantt bounds for Graph 10
  const ganttItems = (ganttQ.data?.items || []).filter((g) => g.opened_at);
  const ganttTimes = ganttItems.flatMap((g) => [
    new Date(g.opened_at!).getTime(),
    g.closed_at ? new Date(g.closed_at).getTime() : Date.now(),
  ]);
  const minGantt = ganttTimes.length ? Math.min(...ganttTimes) : 0;
  const maxGantt = ganttTimes.length ? Math.max(...ganttTimes) : 1;
  const spanGantt = Math.max(1, maxGantt - minGantt);

  const heatDays = Array.from(new Set((heatQ.data?.items || []).map((i) => i.day)));
  const heatHours = Array.from(new Set((heatQ.data?.items || []).map((i) => i.hour))).sort((a, b) => a - b);
  const maxHeat = Math.max(1, ...(heatQ.data?.items || []).map((i) => i.count));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Operational Analytics
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Interactive visualizations computed directly from deduplicated canonical events and work order lifecycles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PlantSelector value={plantFilter} onChange={setPlantFilter} />
          <select
            aria-label="Analytics time granularity"
            value={granularity}
            onChange={(e) => setGranularity(e.target.value as typeof granularity)}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
          >
            <option value="hour">Hourly</option>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
          <ExportMenu options={[{ label: 'Export Event Volume CSV', onClick: handleExportAnalytics }]} />
        </div>
      </div>

      {/* Row 1: Graph 1 & Graph 2 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCard className="lg:col-span-2" title="1. Event Volume Over Time" subtitle="Total, OPEN, and CLOSE events">
          {volQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !volQ.data?.items.length ? (
            <EmptyState title="Insufficient data" description="No canonical events available for this selection." />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={volQ.data.items}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis dataKey="bucket" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Legend />
                  <Area type="monotone" dataKey="total" name="Total" stroke="#64748B" fill="#64748B" fillOpacity={0.1} isAnimationActive={false} />
                  <Area type="monotone" dataKey="open" name="OPEN" stroke="#2563EB" fill="#2563EB" fillOpacity={0.2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="close" name="CLOSE" stroke="#10B981" fill="#10B981" fillOpacity={0.2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>

        <ChartCard title="2. Work Order Status" subtitle="Open, closed, and incomplete breakdown">
          {woStatusQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !(woStatusQ.data?.total) ? (
            <EmptyState title="No work orders" description="No reconstructed work orders found." />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={woStatusQ.data.items.filter((i) => i.count > 0)}
                    dataKey="count"
                    nameKey="label"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={3}
                    isAnimationActive={false}
                  >
                    {woStatusQ.data.items.filter((i) => i.count > 0).map((e) => (
                      <Cell key={e.status} fill={STATUS_COLORS[e.status] || '#64748B'} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 2: Graph 3 & Graph 4 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="3. Plant Comparison" subtitle="Events, active/closed work orders, and quality issues">
          {plantCompQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !plantCompQ.data?.items.length ? (
            <EmptyState title="No plants" description="No accessible plants available." />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={plantCompQ.data.items}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis dataKey="plant_name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="total_events" name="Total Events" fill="#2563EB" isAnimationActive={false} />
                  <Bar dataKey="active_work_orders" name="Active WOs" fill="#F59E0B" isAnimationActive={false} />
                  <Bar dataKey="closed_work_orders" name="Closed WOs" fill="#10B981" isAnimationActive={false} />
                  <Bar dataKey="data_quality_issues" name="Quality Issues" fill="#EF4444" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>

        <ChartCard
          title="4. Asset Maintenance Ranking"
          subtitle="Top assets by selected workload metric"
          actions={
            <select
              aria-label="Asset ranking metric"
              value={rankMetric}
              onChange={(e) => setRankMetric(e.target.value as typeof rankMetric)}
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
            >
              <option value="work_order_count">Work Order Count</option>
              <option value="event_count">Event Count</option>
              <option value="open_work_orders">Open Work Orders</option>
              <option value="duration_seconds">Completed Maintenance Duration (s)</option>
            </select>
          }
        >
          {assetRankQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !assetRankQ.data?.items.length ? (
            <EmptyState title="No asset records" description="No asset activity in selection." />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={assetRankQ.data.items} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="label" width={105} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="value" name="Metric Value" fill="#2563EB" radius={[0, 5, 5, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 3: Graph 5 (Duration) & Graph 6 (Delay) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title="5. Work Order Duration Distribution"
          subtitle="Valid completed work orders only (incomplete & conflicted excluded)"
        >
          {durQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !durQ.data?.stats ? (
            <EmptyState title="Insufficient completed durations" description="No completed valid work orders in current filter." />
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">Average</div>
                  <div className="font-semibold">{formatDuration(Math.round(durQ.data.stats.avg_seconds))}</div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">Median</div>
                  <div className="font-semibold">{formatDuration(Math.round(durQ.data.stats.median_seconds))}</div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">Minimum</div>
                  <div className="font-semibold">{formatDuration(durQ.data.stats.min_seconds)}</div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">Maximum</div>
                  <div className="font-semibold">{formatDuration(durQ.data.stats.max_seconds)}</div>
                </div>
              </div>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={durQ.data.bins}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                    <XAxis dataKey="range" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Completed WOs" fill="#10B981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </ChartCard>

        <ChartCard
          title="6. Event Arrival Delay Latency"
          subtitle="received_at − occurred_at latency distribution by plant"
        >
          {delayQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !delayQ.data?.summary ? (
            <EmptyState title="No latency telemetry" description="No events ingested yet." />
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-5 gap-2 text-center text-xs">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">Avg</div>
                  <div className="font-semibold">{delayQ.data.summary.avg_seconds}s</div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">Median</div>
                  <div className="font-semibold">{delayQ.data.summary.median_seconds}s</div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">P95</div>
                  <div className="font-semibold">{delayQ.data.summary.p95_seconds}s</div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="text-slate-500 text-[10px]">Max</div>
                  <div className="font-semibold">{delayQ.data.summary.max_seconds}s</div>
                </div>
                <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 p-2">
                  <div className="text-amber-600 text-[10px]">Delayed</div>
                  <div className="font-semibold text-amber-700 dark:text-amber-300">{delayQ.data.summary.delayed_count}</div>
                </div>
              </div>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={delayQ.data.bins}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                    <XAxis dataKey="range" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Events" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 4: Graph 7 (Heatmap) & Graph 8 (Quality Trend) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="7. Event Activity Heatmap" subtitle="Event frequency by day and UTC hour">
          {heatQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !heatQ.data?.items.length ? (
            <EmptyState title="No heatmap data" description="No events available to plot." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-center text-[11px]">
                <thead>
                  <tr>
                    <th className="p-1.5 text-left text-slate-500">Day \ Hour</th>
                    {heatHours.map((h) => (
                      <th key={h} className="p-1.5 font-mono-tech text-slate-500">
                        {String(h).padStart(2, '0')}:00
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {heatDays.map((d) => (
                    <tr key={d}>
                      <td className="p-1.5 text-left font-medium">{d}</td>
                      {heatHours.map((h) => {
                        const cell = heatQ.data?.items.find((i) => i.day === d && i.hour === h);
                        const cnt = cell?.count || 0;
                        const alpha = cnt > 0 ? Math.max(0.2, cnt / maxHeat) : 0;
                        return (
                          <td key={h} className="p-1">
                            <div
                              title={`${d} ${String(h).padStart(2, '0')}:00 — ${cnt} events`}
                              style={{
                                backgroundColor: cnt > 0 ? `rgba(37, 99, 235, ${alpha})` : undefined,
                              }}
                              className={`mx-auto flex h-8 w-10 items-center justify-center rounded font-mono-tech ${
                                cnt > 0
                                  ? 'text-white font-semibold'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                              }`}
                            >
                              {cnt}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ChartCard>

        <ChartCard title="8. Data Quality Trend" subtitle="Valid, duplicate, conflicting, and invalid records">
          {dqTrendQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !dqTrendQ.data?.items.length ? (
            <EmptyState title="No trend data" description="Import event batches to view quality trends." />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={dqTrendQ.data.items}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis dataKey="bucket" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="valid" name="Valid" stroke="#10B981" strokeWidth={2} />
                  <Line type="monotone" dataKey="duplicate" name="Duplicate" stroke="#64748B" strokeWidth={2} />
                  <Line type="monotone" dataKey="conflict" name="Conflict" stroke="#EF4444" strokeWidth={2} />
                  <Line type="monotone" dataKey="invalid" name="Invalid" stroke="#F59E0B" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 5: Graph 9 (Lifecycle Funnel) & Graph 10 (Gantt Timeline) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="9. Work Order Lifecycle Funnel" subtitle="Consistent progression from observed orders to completed lifecycles">
          {funnelQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : !funnelQ.data?.stages.length ? (
            <EmptyState title="No funnel data" description="No work orders recorded." />
          ) : (
            <div className="space-y-3 pt-2">
              {funnelQ.data.stages.map((st, idx) => {
                const maxVal = Math.max(1, funnelQ.data!.stages[0].count);
                const pct = Math.round((st.count / maxVal) * 100);
                const colors = ['bg-blue-600', 'bg-indigo-500', 'bg-emerald-500', 'bg-amber-500'];
                return (
                  <div key={st.stage} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium">{st.stage}</span>
                      <span className="font-mono-tech font-semibold">{st.count} ({pct}%)</span>
                    </div>
                    <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className={`h-full rounded-full ${colors[idx % colors.length]}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ChartCard>

        <ChartCard title="10. Asset Maintenance Timeline" subtitle="Gantt view distinguishing completed vs open intervals">
          {ganttQ.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : ganttItems.length === 0 ? (
            <EmptyState title="No timeline intervals" description="No opened maintenance intervals to display." />
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {ganttItems.map((g, i) => {
                const s = new Date(g.opened_at!).getTime();
                const e = g.closed_at ? new Date(g.closed_at).getTime() : maxGantt;
                const leftPct = Math.max(0, Math.min(95, ((s - minGantt) / spanGantt) * 100));
                const widthPct = Math.max(4, Math.min(100 - leftPct, ((e - s) / spanGantt) * 100));
                return (
                  <div key={`${g.asset_label}-${g.work_order_code}-${i}`} className="text-xs">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-mono-tech font-medium">
                        {g.asset_label} · {g.work_order_code}
                      </span>
                      <StatusBadge status={g.status} />
                    </div>
                    <div className="relative h-4 w-full rounded bg-slate-100 dark:bg-slate-800">
                      <div
                        title={`${g.opened_at} -> ${g.closed_at || 'Still OPEN'}`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className={`absolute top-0.5 bottom-0.5 rounded ${
                          g.status === 'CLOSED'
                            ? 'bg-emerald-500'
                            : g.status === 'OPEN'
                            ? 'bg-blue-600'
                            : 'bg-amber-500'
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}
