import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, AlertTriangle, ArrowRight, ShieldAlert, Download } from 'lucide-react';
import { api, downloadAuthenticatedBlob } from '@/services/api';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { UploadZone } from '@/components/ui/UploadZone';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatTimestamp } from '@/utils/format';

interface PreviewResponse {
  filename: string;
  file_format: string;
  total_rows: number;
  headers: string[];
  suggested_mapping: Record<string, string>;
  preview_rows: Array<Record<string, unknown>>;
}

interface ValidateResponse {
  plant_name: string;
  total_records: number;
  valid_records: number;
  invalid_records: number;
  delayed_records: number;
  errors: Array<{ row_number: number; event_id?: string; errors: string[] }>;
}

interface ImportResult {
  id: string;
  plant_name: string;
  filename: string;
  status: string;
  total_records: number;
  valid_records: number;
  accepted_records: number;
  duplicate_records: number;
  conflict_records: number;
  rejected_records: number;
  delayed_records: number;
  out_of_order_records: number;
  errors: Array<{ row_number: number; event_id?: string; errors: string[] }>;
}

const CANONICAL_FIELDS = [
  { key: 'event_id', label: 'Event ID', required: true },
  { key: 'asset_id', label: 'Asset ID', required: true },
  { key: 'work_order_id', label: 'Work Order ID', required: true },
  { key: 'type', label: 'Event Type (OPEN/CLOSE)', required: true },
  { key: 'occurred_at', label: 'Occurred At (UTC)', required: true },
  { key: 'received_at', label: 'Received At (UTC)', required: true },
  { key: 'plant_id', label: 'Plant ID (Optional)', required: false },
];

export function DataImportPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const { plants, selectedPlantId, displayTimezone } = useWorkspace();

  const [targetPlantId, setTargetPlantId] = useState(
    searchParams.get('plant_id') || selectedPlantId || plants[0]?.id || ''
  );
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [strictAtomic, setStrictAtomic] = useState(true);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const historyQ = useQuery({
    queryKey: ['import-history'],
    queryFn: () =>
      api.get<{
        items: Array<{
          id: string;
          plant_name: string;
          filename: string;
          file_format: string;
          uploaded_at: string;
          total_records: number;
          accepted_records: number;
          duplicate_records: number;
          conflict_records: number;
          rejected_records: number;
          status: string;
        }>;
      }>('/imports?page_size=15'),
  });

  const canImport =
    user?.role === 'admin' ||
    user?.plant_access.some((pa) => pa.plant_id === (targetPlantId || plants[0]?.id) && pa.plant_role === 'manager');

  const handleFileSelected = async (selected: File) => {
    setFile(selected);
    setValidation(null);
    setImportResult(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', selected);
      const res = await api.post<PreviewResponse>('/imports/preview', fd);
      setPreview(res);
      setMapping(res.suggested_mapping || {});
    } catch (err) {
      toast({ kind: 'error', title: 'Preview failed', description: (err as Error).message });
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const effectivePlantId = targetPlantId || plants[0]?.id || '';

  const handleValidate = async () => {
    if (!file || !effectivePlantId) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('plant_id', effectivePlantId);
      fd.append('column_mapping', JSON.stringify(mapping));
      fd.append('file', file);
      const res = await api.post<ValidateResponse>('/imports/validate', fd);
      setValidation(res);
    } catch (err) {
      toast({ kind: 'error', title: 'Validation error', description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteImport = async () => {
    if (!file || !effectivePlantId) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('plant_id', effectivePlantId);
      fd.append('column_mapping', JSON.stringify(mapping));
      fd.append('strict_atomic', String(strictAtomic));
      fd.append('file', file);
      const res = await api.post<ImportResult>('/imports/execute', fd);
      setImportResult(res);
      toast({
        kind: 'success',
        title: 'Import completed',
        description: `${res.accepted_records} accepted, ${res.duplicate_records} duplicates, ${res.conflict_records} conflicts.`,
      });
      queryClient.invalidateQueries();
    } catch (err) {
      toast({ kind: 'error', title: 'Import rejected', description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Data Import & Processing Engine
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Upload CSV, XLSX, or JSON event feeds with column mapping, strict UTC validation, and atomic deduplication.
        </p>
      </div>

      {!canImport && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>
            Read-only access: importing event feeds requires a Plant Manager or Administrator role for the selected plant.
          </span>
        </div>
      )}

      {/* Step 1 & 2: Target Plant + Upload */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">1. Select Target Plant & Upload File</h2>
            <p className="text-xs text-slate-500">All event, asset, and work order identifiers are scoped to this plant.</p>
          </div>
          <PlantSelector value={effectivePlantId} onChange={setTargetPlantId} includeAllOption={false} />
        </div>

        <UploadZone onFileSelected={handleFileSelected} selectedFile={file} disabled={!canImport || busy} />
      </div>

      {/* Step 3 & 4: Preview & Column Mapping */}
      {preview && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">2. Map Columns & Preview ({preview.total_rows} rows detected)</h2>
              <p className="text-xs text-slate-500">Format: {preview.file_format.toUpperCase()}</p>
            </div>
            <button
              type="button"
              onClick={handleValidate}
              disabled={busy || !canImport}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              Validate Records <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {CANONICAL_FIELDS.map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  {f.label} {f.required && <span className="text-red-500">*</span>}
                </label>
                <select
                  value={mapping[f.key] || ''}
                  onChange={(e) => setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
                >
                  <option value="">{f.required ? '-- Select column --' : '(Use selected plant)'}</option>
                  {preview.headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-[11px] uppercase text-slate-500">
                <tr>
                  {preview.headers.map((h) => (
                    <th key={h} className="px-3 py-2 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {preview.preview_rows.slice(0, 6).map((row, idx) => (
                  <tr key={idx}>
                    {preview.headers.map((h) => (
                      <td key={h} className="px-3 py-2 font-mono-tech whitespace-nowrap">
                        {String(row[h] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Step 5 & 6: Validation Results & Confirm Import */}
      {validation && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">3. Validation Results — {validation.plant_name}</h2>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={strictAtomic}
                  onChange={(e) => setStrictAtomic(e.target.checked)}
                />
                Strict atomic import (reject entire batch if any row invalid)
              </label>
              <button
                type="button"
                onClick={handleExecuteImport}
                disabled={busy || !canImport || (strictAtomic && validation.invalid_records > 0)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Confirm & Process Events
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3">
              <div className="text-slate-500">Total Records</div>
              <div className="mt-1 text-lg font-bold">{validation.total_records}</div>
            </div>
            <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 p-3">
              <div className="text-emerald-700 dark:text-emerald-300">Valid Records</div>
              <div className="mt-1 text-lg font-bold text-emerald-700 dark:text-emerald-300">{validation.valid_records}</div>
            </div>
            <div className="rounded-lg bg-red-50 dark:bg-red-950/30 p-3">
              <div className="text-red-700 dark:text-red-300">Invalid Records</div>
              <div className="mt-1 text-lg font-bold text-red-700 dark:text-red-300">{validation.invalid_records}</div>
            </div>
            <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 p-3">
              <div className="text-amber-700 dark:text-amber-300">Delayed Arrivals</div>
              <div className="mt-1 text-lg font-bold text-amber-700 dark:text-amber-300">{validation.delayed_records}</div>
            </div>
          </div>

          {validation.errors.length > 0 && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20 p-3 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-300">
                <AlertTriangle className="h-4 w-4" /> Validation Errors
              </div>
              {validation.errors.slice(0, 10).map((e) => (
                <div key={e.row_number} className="text-[11px] text-red-700 dark:text-red-300 font-mono-tech">
                  Row #{e.row_number} ({e.event_id || 'N/A'}): {e.errors.join('; ')}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step 7: Reconciled Import Summary */}
      {importResult && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                4. Import Summary — {importResult.filename}
              </h2>
              <p className="text-xs text-emerald-700 dark:text-emerald-300">
                Mutually exclusive outcome counts reconcile to {importResult.total_records} total records:
                {' '}{importResult.accepted_records} accepted + {importResult.duplicate_records} exact duplicates + {importResult.conflict_records} conflicts + {importResult.rejected_records} rejected.
              </p>
            </div>
            {importResult.errors.length > 0 && (
              <button
                type="button"
                onClick={() => downloadAuthenticatedBlob(`/imports/${importResult.id}/errors`, `import-${importResult.id}-errors.csv`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Error Report CSV
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7 text-xs">
            {[
              ['Total Received', importResult.total_records],
              ['Valid Records', importResult.valid_records],
              ['Accepted', importResult.accepted_records],
              ['Exact Duplicates', importResult.duplicate_records],
              ['Conflicts', importResult.conflict_records],
              ['Delayed (Flag)', importResult.delayed_records],
              ['Out-of-Order (Flag)', importResult.out_of_order_records],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5">
                <div className="text-[10px] text-slate-500">{label}</div>
                <div className="mt-0.5 text-base font-bold">{val}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Import History */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h2 className="text-sm font-semibold mb-3">Import Audit History</h2>
        {!historyQ.data?.items.length ? (
          <EmptyState title="No imports yet" description="Upload a CSV, XLSX, or JSON event file above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">File</th>
                  <th className="py-2 pr-3">Plant</th>
                  <th className="py-2 pr-3">Total</th>
                  <th className="py-2 pr-3">Accepted</th>
                  <th className="py-2 pr-3">Duplicates</th>
                  <th className="py-2 pr-3">Conflicts</th>
                  <th className="py-2 pr-3">Rejected</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Uploaded At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {historyQ.data.items.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2 pr-3 font-medium">{b.filename}</td>
                    <td className="py-2 pr-3">{b.plant_name}</td>
                    <td className="py-2 pr-3 font-mono-tech">{b.total_records}</td>
                    <td className="py-2 pr-3 font-mono-tech text-emerald-600">{b.accepted_records}</td>
                    <td className="py-2 pr-3 font-mono-tech">{b.duplicate_records}</td>
                    <td className="py-2 pr-3 font-mono-tech text-red-600">{b.conflict_records}</td>
                    <td className="py-2 pr-3 font-mono-tech">{b.rejected_records}</td>
                    <td className="py-2 pr-3"><StatusBadge status={b.status === 'completed' ? 'ACCEPTED' : 'REJECTED'} label={b.status} /></td>
                    <td className="py-2 text-[11px] text-slate-500">{formatTimestamp(b.uploaded_at, displayTimezone)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
