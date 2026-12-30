import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { ArrowRight } from 'lucide-react';
import { api, buildQuery } from '@/services/api';
import { EventItem } from '@/types';
import { useWorkspace } from '@/context/WorkspaceContext';
import { DataTable } from '@/components/tables/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { DetailDrawer } from '@/components/ui/DetailDrawer';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { formatTimestamp } from '@/utils/format';

interface EventDetailPayload extends EventItem {
  payload_hash?: string;
  raw_payload: Record<string, unknown>;
  validation_errors: string[];
  duplicate_count_versions: number;
  versions: Array<{
    id: string;
    asset_code: string;
    work_order_code: string;
    event_type: string;
    occurred_at: string;
    received_at: string;
    payload_hash: string;
  }>;
  pipeline: Array<{
    stage: string;
    status: string;
    detail: string;
  }>;
}

export function EventExplorerPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedPlantId, displayTimezone } = useWorkspace();

  const [plantFilter, setPlantFilter] = useState(searchParams.get('plant_id') || selectedPlantId);
  const [eventType, setEventType] = useState('');
  const [processingStatus, setProcessingStatus] = useState('');
  const [delayedOnly, setDelayedOnly] = useState(searchParams.get('delayed_only') === 'true');
  const [oooOnly, setOooOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('event'));
  const [jsonTab, setJsonTab] = useState<'table' | 'json'>('table');

  useEffect(() => {
    const ev = searchParams.get('event');
    if (ev) setSelectedId(ev);
  }, [searchParams]);

  const effectivePlant = plantFilter || selectedPlantId;

  const eventsQ = useQuery({
    queryKey: ['events-explorer', effectivePlant, eventType, processingStatus, delayedOnly, oooOnly, search, page],
    queryFn: () =>
      api.get<{ items: EventItem[]; total: number; page: number; page_size: number }>(
        `/events${buildQuery({
          plant_id: effectivePlant || undefined,
          event_type: eventType || undefined,
          processing_status: processingStatus || undefined,
          delayed_only: delayedOnly || undefined,
          out_of_order_only: oooOnly || undefined,
          search: search || undefined,
          page,
          page_size: 25,
        })}`
      ),
  });

  const detailQ = useQuery({
    queryKey: ['event-detail', selectedId],
    queryFn: () => api.get<EventDetailPayload>(`/events/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const relatedQ = useQuery({
    queryKey: ['event-related', selectedId],
    queryFn: () => api.get<{ items: EventItem[] }>(`/events/${selectedId}/related`),
    enabled: Boolean(selectedId),
  });

  const columns: ColumnDef<EventItem, unknown>[] = [
    { accessorKey: 'plant_name', header: 'Source Plant' },
    {
      accessorKey: 'source_event_id',
      header: 'Event ID',
      cell: ({ row }) => (
        <span className="font-mono-tech font-semibold text-slate-900 dark:text-white">
          {row.original.source_event_id || '—'}
        </span>
      ),
    },
    {
      accessorKey: 'asset_code',
      header: 'Asset ID',
      cell: ({ row }) => <span className="font-mono-tech">{row.original.asset_code || '—'}</span>,
    },
    {
      accessorKey: 'work_order_code',
      header: 'Work Order ID',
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
        <span className="text-[11px] text-slate-500">
          {formatTimestamp(row.original.occurred_at, displayTimezone)}
        </span>
      ),
    },
    {
      accessorKey: 'received_at',
      header: 'Received At',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500">
          {formatTimestamp(row.original.received_at, displayTimezone)}
        </span>
      ),
    },
    {
      accessorKey: 'arrival_delay_seconds',
      header: 'Delay',
      cell: ({ row }) => (
        <span className="font-mono-tech text-xs">
          {row.original.arrival_delay_seconds !== null && row.original.arrival_delay_seconds !== undefined
            ? `${row.original.arrival_delay_seconds}s`
            : '—'}
        </span>
      ),
    },
    {
      accessorKey: 'validation_status',
      header: 'Validation',
      cell: ({ row }) => <StatusBadge status={row.original.validation_status} />,
    },
    {
      accessorKey: 'processing_status',
      header: 'Processing',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <StatusBadge status={row.original.processing_status} />
          {row.original.is_out_of_order && <StatusBadge status="OUT_OF_ORDER" label="OOO" />}
        </div>
      ),
    },
  ];

  const detail = detailQ.data;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Event Explorer
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Investigate raw event ingestion records, deduplication outcomes, conflicts, and arrival latencies.
        </p>
      </div>

      <FilterBar
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search event ID, asset, or work order..."
        onReset={() => {
          setPlantFilter('');
          setEventType('');
          setProcessingStatus('');
          setDelayedOnly(false);
          setOooOnly(false);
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
          aria-label="Filter by event type"
          value={eventType}
          onChange={(e) => {
            setEventType(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
        >
          <option value="">All Types</option>
          <option value="OPEN">OPEN</option>
          <option value="CLOSE">CLOSE</option>
        </select>
        <select
          aria-label="Filter by processing status"
          value={processingStatus}
          onChange={(e) => {
            setProcessingStatus(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
        >
          <option value="">All Processing States</option>
          <option value="ACCEPTED">Accepted</option>
          <option value="EXACT_DUPLICATE">Exact Duplicate</option>
          <option value="CONFLICT">Conflict</option>
          <option value="REJECTED">Rejected</option>
        </select>
        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 px-2 cursor-pointer">
          <input
            type="checkbox"
            checked={delayedOnly}
            onChange={(e) => {
              setDelayedOnly(e.target.checked);
              setPage(1);
            }}
          />
          Delayed
        </label>
        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 px-2 cursor-pointer">
          <input
            type="checkbox"
            checked={oooOnly}
            onChange={(e) => {
              setOooOnly(e.target.checked);
              setPage(1);
            }}
          />
          Out-of-Order
        </label>
      </FilterBar>

      {eventsQ.error ? (
        <ErrorState message={(eventsQ.error as Error).message} onRetry={() => eventsQ.refetch()} />
      ) : (
        <DataTable
          data={eventsQ.data?.items || []}
          columns={columns}
          isLoading={eventsQ.isLoading}
          total={eventsQ.data?.total}
          page={page}
          pageSize={25}
          onPageChange={setPage}
          onRowClick={(ev) => setSelectedId(ev.id)}
        />
      )}

      <DetailDrawer
        open={Boolean(selectedId)}
        onClose={() => {
          setSelectedId(null);
          if (searchParams.has('event')) {
            searchParams.delete('event');
            setSearchParams(searchParams);
          }
        }}
        title={detail ? `Event ${detail.source_event_id || detail.id}` : 'Event Inspection'}
        subtitle={detail ? `${detail.plant_name} · Source: ${detail.source_filename} (Row #${detail.row_number})` : ''}
      >
        {detailQ.isLoading ? (
          <LoadingSkeleton rows={6} />
        ) : detail ? (
          <div className="space-y-5 text-xs">
            {/* Visual 6-stage Pipeline */}
            <div>
              <h4 className="font-semibold mb-2">Event Processing Pipeline</h4>
              <div className="flex flex-wrap items-center gap-1.5">
                {detail.pipeline.map((p, idx) => (
                  <React.Fragment key={p.stage}>
                    <div
                      title={p.detail}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5"
                    >
                      <div className="text-[10px] text-slate-500">{p.stage}</div>
                      <div className="mt-0.5 font-semibold text-[11px]">{p.status}</div>
                    </div>
                    {idx < detail.pipeline.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-slate-400" />}
                  </React.Fragment>
                ))}
              </div>
              <div className="mt-2 space-y-1">
                {detail.pipeline.map((p) => (
                  <div key={p.stage} className="text-[11px] text-slate-500">
                    <strong className="text-slate-700 dark:text-slate-300">{p.stage}:</strong> {p.detail}
                  </div>
                ))}
              </div>
            </div>

            {/* Table vs Raw JSON view */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="font-semibold">Record Payload</h4>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setJsonTab('table')}
                    className={`px-2.5 py-1 text-[11px] cursor-pointer ${
                      jsonTab === 'table' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-900'
                    }`}
                  >
                    Parsed Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setJsonTab('json')}
                    className={`px-2.5 py-1 text-[11px] cursor-pointer ${
                      jsonTab === 'json' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-900'
                    }`}
                  >
                    Raw JSON
                  </button>
                </div>
              </div>

              {jsonTab === 'table' ? (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {[
                    ['Plant', `${detail.plant_name} (${detail.plant_code})`],
                    ['Event ID', detail.source_event_id],
                    ['Asset ID', detail.asset_code],
                    ['Work Order ID', detail.work_order_code],
                    ['Type', detail.event_type],
                    ['Occurred At', formatTimestamp(detail.occurred_at, displayTimezone)],
                    ['Received At', formatTimestamp(detail.received_at, displayTimezone)],
                    ['Arrival Delay', `${detail.arrival_delay_seconds ?? '—'}s`],
                    ['Ingested At', formatTimestamp(detail.ingested_at, displayTimezone)],
                    ['Payload Hash', detail.payload_hash || '—'],
                  ].map(([k, v]) => (
                    <div key={String(k)} className="flex justify-between px-3 py-2 gap-3">
                      <span className="text-slate-500">{k}</span>
                      <span className="font-mono-tech text-right break-all">{v || '—'}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="rounded-lg bg-slate-950 p-3 text-[11px] text-emerald-300 overflow-x-auto font-mono-tech">
                  {JSON.stringify(detail.raw_payload, null, 2)}
                </pre>
              )}
            </div>

            {detail.versions.length > 1 && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20 p-3">
                <h4 className="font-semibold text-red-700 dark:text-red-300 mb-2">
                  Conflicting Versions Preserved ({detail.versions.length})
                </h4>
                <div className="space-y-1.5">
                  {detail.versions.map((v) => (
                    <div key={v.id} className="rounded bg-white dark:bg-slate-900 p-2 text-[11px] font-mono-tech">
                      {v.event_type} · {v.asset_code} / {v.work_order_code} · occ {v.occurred_at} · rec {v.received_at}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="font-semibold mb-2">Related Events ({relatedQ.data?.items.length || 0})</h4>
              <div className="space-y-1.5">
                {(relatedQ.data?.items || []).map((rel) => (
                  <div
                    key={rel.id}
                    onClick={() => setSelectedId(rel.id)}
                    className="flex items-center justify-between rounded-lg border border-slate-100 dark:border-slate-800 p-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <span className="font-mono-tech">
                      {rel.source_event_id} · {rel.event_type} · {rel.work_order_code}
                    </span>
                    <StatusBadge status={rel.processing_status} />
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
