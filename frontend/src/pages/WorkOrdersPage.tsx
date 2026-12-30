import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { CheckCircle2, CircleDot, AlertTriangle, ArrowRight } from 'lucide-react';
import { api, buildQuery } from '@/services/api';
import { WorkOrderItem } from '@/types';
import { useWorkspace } from '@/context/WorkspaceContext';
import { DataTable } from '@/components/tables/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ExportMenu } from '@/components/ui/ExportMenu';
import { DetailDrawer } from '@/components/ui/DetailDrawer';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { exportArrayToCsv, formatDuration, formatTimestamp } from '@/utils/format';

interface WorkOrderDetailPayload extends WorkOrderItem {
  events: Array<{
    id: string;
    source_event_id: string;
    event_type: string;
    occurred_at: string;
    received_at: string;
    arrival_delay_seconds: number;
    processing_status: string;
    lifecycle_flag?: string | null;
  }>;
  processing_history: Array<{
    raw_event_id: string;
    source_event_id: string;
    event_type: string;
    validation_status: string;
    processing_status: string;
    ingested_at: string;
    row_number: number;
  }>;
}

export function WorkOrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedPlantId, displayTimezone } = useWorkspace();

  const [plantFilter, setPlantFilter] = useState(searchParams.get('plant_id') || selectedPlantId);
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedWoId, setSelectedWoId] = useState<string | null>(searchParams.get('wo'));

  useEffect(() => {
    const st = searchParams.get('status');
    if (st !== null) setStatusFilter(st);
    const wo = searchParams.get('wo');
    if (wo) setSelectedWoId(wo);
  }, [searchParams]);

  const effectivePlant = plantFilter || selectedPlantId;

  const woQ = useQuery({
    queryKey: ['work-orders', effectivePlant, statusFilter, incompleteOnly, search, page],
    queryFn: () =>
      api.get<{ items: WorkOrderItem[]; total: number; page: number; page_size: number }>(
        `/work-orders${buildQuery({
          plant_id: effectivePlant || undefined,
          status: statusFilter || undefined,
          incomplete_only: incompleteOnly || undefined,
          search: search || undefined,
          page,
          page_size: 20,
        })}`
      ),
  });

  const detailQ = useQuery({
    queryKey: ['work-order-detail', selectedWoId],
    queryFn: () => api.get<WorkOrderDetailPayload>(`/work-orders/${selectedWoId}`),
    enabled: Boolean(selectedWoId),
  });

  const columns: ColumnDef<WorkOrderItem, unknown>[] = [
    {
      accessorKey: 'work_order_code',
      header: 'Work Order ID',
      cell: ({ row }) => (
        <span className="font-mono-tech font-semibold text-slate-900 dark:text-white">
          {row.original.work_order_code}
        </span>
      ),
    },
    { accessorKey: 'plant_name', header: 'Plant' },
    {
      accessorKey: 'asset_code',
      header: 'Asset ID',
      cell: ({ row }) => <span className="font-mono-tech">{row.original.asset_code}</span>,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      accessorKey: 'opened_at',
      header: 'Opened At',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500">
          {formatTimestamp(row.original.opened_at, displayTimezone)}
        </span>
      ),
    },
    {
      accessorKey: 'closed_at',
      header: 'Closed At',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500">
          {formatTimestamp(row.original.closed_at, displayTimezone)}
        </span>
      ),
    },
    {
      accessorKey: 'duration_seconds',
      header: 'Duration',
      cell: ({ row }) => (
        <span className="font-mono-tech text-xs">{formatDuration(row.original.duration_seconds)}</span>
      ),
    },
    { accessorKey: 'event_count', header: 'Events' },
    {
      accessorKey: 'lifecycle_quality',
      header: 'Quality Flags',
      cell: ({ row }) =>
        row.original.lifecycle_quality === 'VALID' ? (
          <StatusBadge status="VALID" label="Clean" />
        ) : (
          <StatusBadge status="WARNING" label={row.original.lifecycle_quality} />
        ),
    },
  ];

  const handleExport = () => {
    const rows = woQ.data?.items || [];
    exportArrayToCsv(
      'plantpulse-work-orders.csv',
      ['Work Order ID', 'Plant', 'Asset ID', 'Status', 'Opened At', 'Closed At', 'Duration (s)', 'Events', 'Lifecycle Quality'],
      rows.map((w) => [
        w.work_order_code,
        w.plant_name,
        w.asset_code,
        w.status,
        w.opened_at || '',
        w.closed_at || '',
        w.duration_seconds ?? '',
        w.event_count,
        w.lifecycle_quality,
      ])
    );
  };

  const detail = detailQ.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Work Order Management
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Reconstructed maintenance lifecycles, duration metrics, and incomplete or conflicting order inspection.
          </p>
        </div>
        <ExportMenu options={[{ label: 'Export Filtered CSV', onClick: handleExport }]} />
      </div>

      <FilterBar
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search work order ID or asset ID..."
        onReset={() => {
          setPlantFilter('');
          setStatusFilter('');
          setIncompleteOnly(false);
          setSearch('');
          setPage(1);
          setSearchParams({});
        }}
      >
        <PlantSelector
          value={plantFilter}
          onChange={(v) => {
            setPlantFilter(v);
            setPage(1);
          }}
        />
        <select
          aria-label="Filter by work order status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
        >
          <option value="">All Statuses</option>
          <option value="OPEN">OPEN</option>
          <option value="CLOSED">CLOSED</option>
          <option value="INCOMPLETE">INCOMPLETE</option>
          <option value="CONFLICT">CONFLICT</option>
        </select>
        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 px-2 cursor-pointer">
          <input
            type="checkbox"
            checked={incompleteOnly}
            onChange={(e) => {
              setIncompleteOnly(e.target.checked);
              setPage(1);
            }}
            className="rounded border-slate-300 text-blue-600"
          />
          Incomplete / Open / Conflict only
        </label>
      </FilterBar>

      {woQ.error ? (
        <ErrorState message={(woQ.error as Error).message} onRetry={() => woQ.refetch()} />
      ) : (
        <DataTable
          data={woQ.data?.items || []}
          columns={columns}
          isLoading={woQ.isLoading}
          total={woQ.data?.total}
          page={page}
          pageSize={20}
          onPageChange={setPage}
          onRowClick={(row) => setSelectedWoId(row.id)}
        />
      )}

      <DetailDrawer
        open={Boolean(selectedWoId)}
        onClose={() => {
          setSelectedWoId(null);
          if (searchParams.has('wo')) {
            searchParams.delete('wo');
            setSearchParams(searchParams);
          }
        }}
        title={detail ? `Work Order ${detail.work_order_code}` : 'Work Order Details'}
        subtitle={detail ? `${detail.plant_name} · Asset ${detail.asset_code}` : ''}
      >
        {detailQ.isLoading ? (
          <LoadingSkeleton rows={6} />
        ) : detail ? (
          <div className="space-y-6 text-xs">
            {/* Step-based lifecycle visualization (OPEN -> CLOSE only) */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4">
              <div className="mb-3 font-semibold text-slate-700 dark:text-slate-200">
                Lifecycle State Progression
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full ${
                      detail.opened_at ? 'bg-blue-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-500'
                    }`}
                  >
                    <CircleDot className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="font-semibold">OPEN</div>
                    <div className="text-[11px] text-slate-500">
                      {detail.open_event_id ? `Event ${detail.open_event_id}` : 'Missing OPEN'}
                    </div>
                  </div>
                </div>

                <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />

                <div className="flex items-center gap-2">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full ${
                      detail.status === 'CLOSED'
                        ? 'bg-emerald-600 text-white'
                        : detail.status === 'CONFLICT'
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-500'
                    }`}
                  >
                    {detail.status === 'CONFLICT' ? (
                      <AlertTriangle className="h-4 w-4" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                  </div>
                  <div>
                    <div className="font-semibold">
                      {detail.status === 'CONFLICT' ? 'CONFLICT' : 'CLOSE'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {detail.close_event_id
                        ? `Event ${detail.close_event_id}`
                        : detail.status === 'OPEN'
                        ? 'Awaiting CLOSE'
                        : detail.status}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-100 dark:border-slate-800 p-3">
                <div className="text-slate-500">Status</div>
                <div className="mt-1"><StatusBadge status={detail.status} /></div>
              </div>
              <div className="rounded-lg border border-slate-100 dark:border-slate-800 p-3">
                <div className="text-slate-500">Lifecycle Duration</div>
                <div className="mt-1 font-mono-tech font-bold text-sm">{formatDuration(detail.duration_seconds)}</div>
              </div>
              <div className="rounded-lg border border-slate-100 dark:border-slate-800 p-3">
                <div className="text-slate-500">Opened At</div>
                <div className="mt-1 text-[11px]">{formatTimestamp(detail.opened_at, displayTimezone)}</div>
              </div>
              <div className="rounded-lg border border-slate-100 dark:border-slate-800 p-3">
                <div className="text-slate-500">Closed At</div>
                <div className="mt-1 text-[11px]">{formatTimestamp(detail.closed_at, displayTimezone)}</div>
              </div>
            </div>

            {detail.flags && detail.flags.length > 0 && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-3">
                <div className="font-semibold text-amber-800 dark:text-amber-300">Data Quality Warnings</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {detail.flags.map((f) => (
                    <StatusBadge key={f} status="WARNING" label={f} />
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="font-semibold mb-2">Source Events ({detail.events.length})</h4>
              <div className="space-y-2">
                {detail.events.map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-slate-100 dark:border-slate-800 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tech font-semibold">{ev.source_event_id}</span>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={ev.event_type} />
                        <StatusBadge status={ev.processing_status} />
                      </div>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      Occurred: {formatTimestamp(ev.occurred_at, displayTimezone)} · Delay: {ev.arrival_delay_seconds}s
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="font-semibold mb-2">Raw Ingestion History ({detail.processing_history.length})</h4>
              <div className="space-y-1.5">
                {detail.processing_history.map((ph) => (
                  <div
                    key={ph.raw_event_id}
                    className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-800/40 px-3 py-2 text-[11px]"
                  >
                    <span className="font-mono-tech">
                      Row #{ph.row_number} · {ph.source_event_id} ({ph.event_type})
                    </span>
                    <StatusBadge status={ph.processing_status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </DetailDrawer>
    </div>
  );
}
