import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Printer, Play, ChevronRight, Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, downloadAuthenticatedBlob } from '@/services/api';
import { ReportSummary } from '@/types';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/context/ToastContext';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { formatDuration, formatTimestamp } from '@/utils/format';

interface AssetRow {
  rank: number;
  asset_id: string;
  downtime_seconds: number;
  open_orders: string[];
  work_order_count: number;
  event_count: number;
}

interface IssueRow {
  seq: number;
  event_id: string;
  reason: string;
  asset_id?: string;
  work_order_id?: string;
  details?: string;
}

const REPORT_TYPES = [
  { value: 'plant_operations', label: 'Plant Operations Report' },
  { value: 'asset_maintenance', label: 'Asset Maintenance Report' },
  { value: 'work_order_lifecycle', label: 'Work Order Lifecycle Report' },
  { value: 'event_activity', label: 'Event Activity Report' },
  { value: 'data_quality', label: 'Data Quality Report' },
  { value: 'event_delay', label: 'Event Delay Report' },
];

export function ReportsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { plants, selectedPlantId, displayTimezone } = useWorkspace();

  const [plantId, setPlantId] = useState(selectedPlantId || plants[0]?.id || '');
  const [reportType, setReportType] = useState('plant_operations');
  const [windowFrom, setWindowFrom] = useState('2026-12-30T09:00:00Z');
  const [asOf, setAsOf] = useState('2026-12-30T10:00:00Z');
  const [knownAt, setKnownAt] = useState('2026-12-30T10:00:00Z');
  const [generating, setGenerating] = useState(false);

  const [activeReport, setActiveReport] = useState<ReportSummary | null>(null);
  const [assetsList, setAssetsList] = useState<AssetRow[]>([]);
  const [assetsCursor, setAssetsCursor] = useState<string | null>(null);
  const [issuesList, setIssuesList] = useState<IssueRow[]>([]);
  const [issuesCursor, setIssuesCursor] = useState<string | null>(null);
  const [loadingReportRows, setLoadingReportRows] = useState(false);
  const [lookupId, setLookupId] = useState('');

  const effectivePlantId = plantId || plants[0]?.id || '';

  const reportsQ = useQuery({
    queryKey: ['reports-list'],
    queryFn: () => api.get<{ items: ReportSummary[] }>('/reports?page_size=25'),
  });

  const loadSnapshotData = async (rep: ReportSummary) => {
    setActiveReport(rep);
    setLoadingReportRows(true);
    try {
      const [aRes, iRes] = await Promise.all([
        api.get<{ items: AssetRow[]; next_cursor: string | null }>(`/reports/${rep.id}/assets?limit=10`),
        api.get<{ items: IssueRow[]; next_cursor: string | null }>(`/reports/${rep.id}/issues?limit=10`),
      ]);
      setAssetsList(aRes.items);
      setAssetsCursor(aRes.next_cursor);
      setIssuesList(iRes.items);
      setIssuesCursor(iRes.next_cursor);
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to load snapshot', description: (err as Error).message });
    } finally {
      setLoadingReportRows(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectivePlantId) return;
    setGenerating(true);
    try {
      const rep = await api.post<ReportSummary>('/reports/generate', {
        plant_id: effectivePlantId,
        report_type: reportType,
        window_from: windowFrom,
        as_of: asOf,
        known_at: knownAt,
      });
      toast({ kind: 'success', title: 'Immutable report snapshot created', description: `ID: ${rep.id}` });
      queryClient.invalidateQueries({ queryKey: ['reports-list'] });
      await loadSnapshotData(rep);
    } catch (err) {
      toast({ kind: 'error', title: 'Report generation failed', description: (err as Error).message });
    } finally {
      setGenerating(false);
    }
  };

  const handleLookupById = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupId.trim()) return;
    try {
      const rep = await api.get<ReportSummary>(`/reports/${lookupId.trim()}`);
      await loadSnapshotData(rep);
    } catch (err) {
      toast({ kind: 'error', title: 'Report not found', description: (err as Error).message });
    }
  };

  const loadMoreAssets = async () => {
    if (!activeReport || !assetsCursor) return;
    const res = await api.get<{ items: AssetRow[]; next_cursor: string | null }>(
      `/reports/${activeReport.id}/assets?limit=10&cursor=${encodeURIComponent(assetsCursor)}`
    );
    setAssetsList((prev) => [...prev, ...res.items]);
    setAssetsCursor(res.next_cursor);
  };

  const loadMoreIssues = async () => {
    if (!activeReport || !issuesCursor) return;
    const res = await api.get<{ items: IssueRow[]; next_cursor: string | null }>(
      `/reports/${activeReport.id}/issues?limit=10&cursor=${encodeURIComponent(issuesCursor)}`
    );
    setIssuesList((prev) => [...prev, ...res.items]);
    setIssuesCursor(res.next_cursor);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Operational Reports & Point-in-Time Snapshots
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Generate immutable, auditable maintenance snapshots using exact UTC occurrence and knowledge cutoffs.
          </p>
        </div>
        <form onSubmit={handleLookupById} className="flex items-center gap-2">
          <input
            type="text"
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            placeholder="Open report by UUID..."
            className="h-9 w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-mono-tech"
          />
          <button
            type="submit"
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Open ID
          </button>
        </form>
      </div>

      {/* Report Builder */}
      <form
        onSubmit={handleGenerate}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 no-print"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Report Type
            </label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt.value} value={rt.value}>{rt.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Target Plant
            </label>
            <PlantSelector value={effectivePlantId} onChange={setPlantId} includeAllOption={false} className="w-full" />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Window Start (from, UTC)
            </label>
            <input
              required
              value={windowFrom}
              onChange={(e) => setWindowFrom(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs font-mono-tech"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Window End (as_of, UTC)
            </label>
            <input
              required
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs font-mono-tech"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Knowledge Cutoff (known_at, UTC)
            </label>
            <input
              required
              value={knownAt}
              onChange={(e) => setKnownAt(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs font-mono-tech"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span>Quick cutoffs:</span>
            <button
              type="button"
              onClick={() => setKnownAt('2026-12-30T10:00:00Z')}
              className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 hover:bg-slate-200 cursor-pointer"
            >
              10:00Z
            </button>
            <button
              type="button"
              onClick={() => setKnownAt('2026-12-30T10:30:00Z')}
              className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 hover:bg-slate-200 cursor-pointer"
            >
              10:30Z
            </button>
          </div>
          <button
            type="submit"
            disabled={generating || !effectivePlantId}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" /> {generating ? 'Generating Snapshot...' : 'Generate Snapshot Report'}
          </button>
        </div>
      </form>

      {/* Active Report Preview */}
      {activeReport && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="space-y-2">
              <BrandLogo darkText size="sm" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">{activeReport.title}</h2>
              <div className="text-[11px] text-slate-500 font-mono-tech space-y-0.5">
                <div>Report ID: {activeReport.id}</div>
                <div>
                  Plant: {activeReport.plant_name} ({activeReport.plant_code}) · Generated: {formatTimestamp(activeReport.created_at, displayTimezone)}
                </div>
                <div>
                  Window: [{activeReport.window_from} → {activeReport.as_of}) · Known At: {activeReport.known_at}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedBlob(`/reports/${activeReport.id}/export?format=csv`, `report-${activeReport.id}.csv`)
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedBlob(`/reports/${activeReport.id}/export?format=pdf`, `report-${activeReport.id}.pdf`)
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" /> PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 px-3 text-xs font-medium text-white cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" /> Print
              </button>
            </div>
          </div>

          {/* Summary Metrics */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3">
              <div className="text-slate-500">Assets Ranked</div>
              <div className="mt-1 text-lg font-bold">{activeReport.summary.asset_count}</div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3">
              <div className="text-slate-500">Combined Asset Downtime</div>
              <div className="mt-1 text-lg font-bold font-mono-tech">
                {activeReport.summary.total_downtime_seconds}s ({formatDuration(activeReport.summary.total_downtime_seconds)})
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3">
              <div className="text-slate-500">Open Orders at Cutoff</div>
              <div className="mt-1 text-lg font-bold">{activeReport.summary.open_work_orders}</div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3">
              <div className="text-slate-500">Replay Issues</div>
              <div className="mt-1 text-lg font-bold text-amber-600">{activeReport.summary.issue_count}</div>
            </div>
          </div>

          {loadingReportRows ? (
            <LoadingSkeleton rows={4} />
          ) : (
            <>
              {assetsList.length > 0 && (
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={assetsList}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                      <XAxis dataKey="asset_id" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="downtime_seconds" name="Downtime (s)" fill="#2563EB" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}

              {/* Asset Downtime Table */}
              <div>
                <h3 className="text-sm font-semibold mb-2">Asset Downtime & Open Work Orders</h3>
                {assetsList.length === 0 ? (
                  <EmptyState title="No visible unconflicted assets" description="No assets met the report cutoffs." />
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/50 text-[11px] uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Rank</th>
                          <th className="px-3 py-2">Asset ID</th>
                          <th className="px-3 py-2">Downtime (seconds)</th>
                          <th className="px-3 py-2">Open Work Orders</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {assetsList.map((a) => (
                          <tr key={a.asset_id}>
                            <td className="px-3 py-2 font-mono-tech">#{a.rank}</td>
                            <td className="px-3 py-2 font-mono-tech font-semibold">{a.asset_id}</td>
                            <td className="px-3 py-2 font-mono-tech">
                              {a.downtime_seconds}s ({formatDuration(a.downtime_seconds)})
                            </td>
                            <td className="px-3 py-2 font-mono-tech">
                              {a.open_orders.length ? a.open_orders.join(', ') : 'None'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {assetsCursor && (
                  <button
                    type="button"
                    onClick={loadMoreAssets}
                    className="mt-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    Load more assets
                  </button>
                )}
              </div>

              {/* Issues Section */}
              <div>
                <h3 className="text-sm font-semibold mb-2">Replay & Data Quality Issues ({issuesList.length})</h3>
                {issuesList.length === 0 ? (
                  <EmptyState title="Zero issues" description="No conflicts or lifecycle anomalies in this snapshot window." />
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/50 text-[11px] uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Event ID</th>
                          <th className="px-3 py-2">Reason</th>
                          <th className="px-3 py-2">Asset / WO</th>
                          <th className="px-3 py-2">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {issuesList.map((iss) => (
                          <tr key={`${iss.seq}-${iss.event_id}`}>
                            <td className="px-3 py-2 font-mono-tech font-semibold">{iss.event_id}</td>
                            <td className="px-3 py-2"><StatusBadge status="WARNING" label={iss.reason} /></td>
                            <td className="px-3 py-2 font-mono-tech">{iss.asset_id || '—'} / {iss.work_order_id || '—'}</td>
                            <td className="px-3 py-2 text-slate-500">{iss.details}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {issuesCursor && (
                  <button
                    type="button"
                    onClick={loadMoreIssues}
                    className="mt-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    Load more issues
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Saved Snapshot Archive */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 no-print">
        <h2 className="text-sm font-semibold mb-3">Saved Immutable Report Snapshots</h2>
        {!reportsQ.data?.items.length ? (
          <EmptyState title="No saved snapshots" description="Generate a report above to preserve a frozen snapshot." />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {reportsQ.data.items.map((r) => (
              <div
                key={r.id}
                onClick={() => loadSnapshotData(r)}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">{r.title}</div>
                  <div className="font-mono-tech text-[11px] text-slate-500">
                    ID: {r.id} · Known At: {r.known_at}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium">
                  View Snapshot <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
