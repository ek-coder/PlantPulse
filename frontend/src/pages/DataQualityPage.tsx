import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { HelpCircle, CheckCircle2 } from 'lucide-react';
import {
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
import { api, buildQuery, downloadAuthenticatedBlob } from '@/services/api';
import { DataQualityIssueItem } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/context/ToastContext';
import { ChartCard } from '@/components/charts/ChartCard';
import { DataTable } from '@/components/tables/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ExportMenu } from '@/components/ui/ExportMenu';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { formatTimestamp } from '@/utils/format';

interface DqSummary {
  quality_score: number;
  formula: string;
  numerator: number;
  denominator: number;
  total_issues: number;
  open_issues: number;
  reviewed_issues: number;
  resolved_issues: number;
  by_issue_type: Array<{ issue_type: string; count: number }>;
  by_plant: Array<{ plant_name: string; count: number }>;
  by_severity: Array<{ severity: string; count: number }>;
  trend: Array<{ bucket: string; valid: number; duplicate: number; conflict: number; invalid: number }>;
}

const PIE_COLORS = ['#2563EB', '#F59E0B', '#EF4444', '#8B5CF6', '#10B981', '#64748B'];

export function DataQualityPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { selectedPlantId, displayTimezone } = useWorkspace();

  const [plantFilter, setPlantFilter] = useState(selectedPlantId);
  const [issueTypeFilter, setIssueTypeFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [reviewStatusFilter, setReviewStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [activeIssue, setActiveIssue] = useState<DataQualityIssueItem | null>(null);
  const [reviewStatus, setReviewStatus] = useState<'OPEN' | 'REVIEWED' | 'RESOLVED'>('REVIEWED');
  const [reviewNotes, setReviewNotes] = useState('');

  const effectivePlant = plantFilter || selectedPlantId;

  const summaryQ = useQuery({
    queryKey: ['dq-summary', effectivePlant],
    queryFn: () =>
      api.get<DqSummary>(`/data-quality/summary${buildQuery({ plant_id: effectivePlant || undefined })}`),
  });

  const issuesQ = useQuery({
    queryKey: ['dq-issues', effectivePlant, issueTypeFilter, severityFilter, reviewStatusFilter, search, page],
    queryFn: () =>
      api.get<{ items: DataQualityIssueItem[]; total: number; page: number; page_size: number }>(
        `/data-quality/issues${buildQuery({
          plant_id: effectivePlant || undefined,
          issue_type: issueTypeFilter || undefined,
          severity: severityFilter || undefined,
          review_status: reviewStatusFilter || undefined,
          search: search || undefined,
          page,
          page_size: 20,
        })}`
      ),
  });

  const canReview = user?.role === 'admin' || user?.role === 'manager';

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeIssue) return;
    try {
      await api.patch(`/data-quality/issues/${activeIssue.id}`, {
        review_status: reviewStatus,
        review_notes: reviewNotes,
      });
      toast({ kind: 'success', title: 'Issue review updated' });
      setActiveIssue(null);
      queryClient.invalidateQueries({ queryKey: ['dq-issues'] });
      queryClient.invalidateQueries({ queryKey: ['dq-summary'] });
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to update issue', description: (err as Error).message });
    }
  };

  const columns: ColumnDef<DataQualityIssueItem, unknown>[] = [
    {
      accessorKey: 'source_event_id',
      header: 'Event ID',
      cell: ({ row }) => <span className="font-mono-tech font-semibold">{row.original.source_event_id || '—'}</span>,
    },
    { accessorKey: 'plant_name', header: 'Plant' },
    {
      accessorKey: 'asset_code',
      header: 'Asset',
      cell: ({ row }) => <span className="font-mono-tech">{row.original.asset_code || '—'}</span>,
    },
    {
      accessorKey: 'issue_type',
      header: 'Issue Type',
      cell: ({ row }) => <span className="font-mono-tech text-xs">{row.original.issue_type}</span>,
    },
    {
      accessorKey: 'severity',
      header: 'Severity',
      cell: ({ row }) => <StatusBadge status={row.original.severity} />,
    },
    {
      accessorKey: 'review_status',
      header: 'Review Status',
      cell: ({ row }) => <StatusBadge status={row.original.review_status} />,
    },
    {
      accessorKey: 'created_at',
      header: 'Detected At',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500">{formatTimestamp(row.original.created_at, displayTimezone)}</span>
      ),
    },
  ];

  const sum = summaryQ.data;
  const scorePct = sum?.quality_score ?? 100;
  const circumference = 2 * Math.PI * 50;
  const dashOffset = circumference - (scorePct / 100) * circumference;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Data Quality Center
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Auditable anomaly tracking for duplicates, conflicting identifiers, unmatched lifecycle transitions, and delays.
          </p>
        </div>
        <ExportMenu
          options={[
            {
              label: 'Export Issues CSV',
              onClick: () =>
                downloadAuthenticatedBlob(
                  `/data-quality/issues/export${buildQuery({ plant_id: effectivePlant || undefined })}`,
                  'plantpulse-data-quality-issues.csv'
                ),
            },
          ]}
        />
      </div>

      {summaryQ.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : summaryQ.error ? (
        <ErrorState message={(summaryQ.error as Error).message} onRetry={() => summaryQ.refetch()} />
      ) : sum ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          {/* Circular Quality Score */}
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 mb-3">
              <span>Ingestion Quality Score</span>
              <span
                title={`${sum.formula} (${sum.numerator} / ${sum.denominator})`}
                className="text-slate-400 cursor-help"
              >
                <HelpCircle className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="relative h-32 w-32">
              <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
                <circle cx="60" cy="60" r="50" fill="none" stroke="currentColor" strokeWidth="10" className="text-slate-100 dark:text-slate-800" />
                <circle
                  cx="60"
                  cy="60"
                  r="50"
                  fill="none"
                  stroke={scorePct >= 90 ? '#10B981' : scorePct >= 75 ? '#F59E0B' : '#EF4444'}
                  strokeWidth="10"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="round"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-bold">{sum.quality_score}%</span>
                <span className="text-[10px] text-slate-500">
                  {sum.numerator}/{sum.denominator} clean
                </span>
              </div>
            </div>
            <div className="mt-4 flex gap-3 text-[11px] text-slate-500">
              <span>Open: <strong>{sum.open_issues}</strong></span>
              <span>Reviewed: <strong>{sum.reviewed_issues}</strong></span>
              <span>Resolved: <strong>{sum.resolved_issues}</strong></span>
            </div>
          </div>

          <ChartCard title="Issue Distribution" subtitle="By category">
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={sum.by_issue_type} dataKey="count" nameKey="issue_type" innerRadius={38} outerRadius={64}>
                    {sum.by_issue_type.map((e, i) => (
                      <Cell key={e.issue_type} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <ChartCard title="Issues by Plant" subtitle="Total flagged anomalies">
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sum.by_plant}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis dataKey="plant_name" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Issues" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <ChartCard title="Quality Trend" subtitle="Valid vs duplicate vs conflict">
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={sum.trend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis dataKey="bucket" tick={{ fontSize: 9 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="valid" stroke="#10B981" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="duplicate" stroke="#64748B" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="conflict" stroke="#EF4444" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      ) : null}

      <FilterBar
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search event ID, asset, or description..."
        onReset={() => {
          setPlantFilter('');
          setIssueTypeFilter('');
          setSeverityFilter('');
          setReviewStatusFilter('');
          setSearch('');
          setPage(1);
        }}
      >
        <PlantSelector value={plantFilter} onChange={setPlantFilter} />
        <select
          aria-label="Filter by issue type"
          value={issueTypeFilter}
          onChange={(e) => setIssueTypeFilter(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
        >
          <option value="">All Issue Types</option>
          <option value="id_conflict">Conflicting Identifiers</option>
          <option value="exact_duplicate">Exact Duplicates</option>
          <option value="already_open">Repeated OPEN</option>
          <option value="not_open">Unmatched CLOSE</option>
          <option value="delayed_arrival">Delayed Arrival</option>
          <option value="out_of_order">Out-of-Order</option>
        </select>
        <select
          aria-label="Filter by severity"
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
        >
          <option value="">All Severities</option>
          <option value="CRITICAL">CRITICAL</option>
          <option value="WARNING">WARNING</option>
          <option value="INFO">INFO</option>
        </select>
        <select
          aria-label="Filter by review status"
          value={reviewStatusFilter}
          onChange={(e) => setReviewStatusFilter(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
        >
          <option value="">All Review States</option>
          <option value="OPEN">OPEN</option>
          <option value="REVIEWED">REVIEWED</option>
          <option value="RESOLVED">RESOLVED</option>
        </select>
      </FilterBar>

      <DataTable
        data={issuesQ.data?.items || []}
        columns={columns}
        isLoading={issuesQ.isLoading}
        total={issuesQ.data?.total}
        page={page}
        pageSize={20}
        onPageChange={setPage}
        onRowClick={(iss) => {
          setActiveIssue(iss);
          setReviewStatus(iss.review_status);
          setReviewNotes(iss.review_notes || '');
        }}
      />

      {activeIssue && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleSaveReview}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4 text-xs"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold">Inspect Quality Issue</h3>
                <p className="text-slate-500 mt-0.5">
                  {activeIssue.plant_name} · Event {activeIssue.source_event_id || 'N/A'} · {activeIssue.issue_type}
                </p>
              </div>
              <StatusBadge status={activeIssue.severity} />
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3 text-slate-700 dark:text-slate-300">
              {activeIssue.description}
            </div>

            <p className="text-[11px] text-slate-500">
              Raw source records remain immutable. Updating review status logs an auditable resolution entry.
            </p>

            <div>
              <label className="block font-medium mb-1">Review Status</label>
              <select
                disabled={!canReview}
                value={reviewStatus}
                onChange={(e) => setReviewStatus(e.target.value as 'OPEN' | 'REVIEWED' | 'RESOLVED')}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5"
              >
                <option value="OPEN">OPEN</option>
                <option value="REVIEWED">REVIEWED</option>
                <option value="RESOLVED">RESOLVED</option>
              </select>
            </div>

            <div>
              <label className="block font-medium mb-1">Review Notes</label>
              <textarea
                disabled={!canReview}
                rows={3}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="Document root cause or reconciliation decision..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActiveIssue(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-medium cursor-pointer"
              >
                Close
              </button>
              {canReview && (
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 font-medium text-white cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Save Review
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
