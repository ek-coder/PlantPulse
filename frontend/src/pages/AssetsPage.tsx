import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ColumnDef } from '@tanstack/react-table';
import { Eye, Pencil, Plus } from 'lucide-react';
import { api, buildQuery } from '@/services/api';
import { AssetItem } from '@/types';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { DataTable } from '@/components/tables/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ExportMenu } from '@/components/ui/ExportMenu';
import { DetailDrawer } from '@/components/ui/DetailDrawer';
import { ErrorState } from '@/components/ui/ErrorState';
import { exportArrayToCsv, formatTimestamp } from '@/utils/format';

export function AssetsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const { plants, selectedPlantId, displayTimezone } = useWorkspace();

  const [plantFilter, setPlantFilter] = useState(selectedPlantId);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [drawerAsset, setDrawerAsset] = useState<AssetItem | null>(null);
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [formPlantId, setFormPlantId] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState('Rotating Equipment');
  const [formCriticality, setFormCriticality] = useState('MEDIUM');
  const [editingId, setEditingId] = useState<string | null>(null);

  const effectivePlant = plantFilter || selectedPlantId;

  const assetsQ = useQuery({
    queryKey: ['assets', effectivePlant, statusFilter, search, page],
    queryFn: () =>
      api.get<{ items: AssetItem[]; total: number; page: number; page_size: number }>(
        `/assets${buildQuery({
          plant_id: effectivePlant || undefined,
          maintenance_state: statusFilter || undefined,
          search: search || undefined,
          page,
          page_size: 20,
        })}`
      ),
  });

  const canEdit = user?.role === 'admin' || user?.role === 'manager';

  const openCreate = () => {
    setModalMode('create');
    setEditingId(null);
    setFormPlantId(effectivePlant || plants[0]?.id || '');
    setFormCode('');
    setFormName('');
    setFormCategory('Rotating Equipment');
    setFormCriticality('MEDIUM');
  };

  const openEdit = (asset: AssetItem) => {
    setModalMode('edit');
    setEditingId(asset.id);
    setFormPlantId(asset.plant_id);
    setFormCode(asset.asset_code);
    setFormName(asset.name);
    setFormCategory(asset.category);
    setFormCriticality(asset.criticality);
  };

  const handleSaveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (modalMode === 'create') {
        await api.post('/assets', {
          plant_id: formPlantId,
          asset_code: formCode,
          name: formName,
          category: formCategory,
          criticality: formCriticality,
        });
        toast({ kind: 'success', title: 'Asset created' });
      } else if (modalMode === 'edit' && editingId) {
        await api.patch(`/assets/${editingId}`, {
          name: formName,
          category: formCategory,
          criticality: formCriticality,
        });
        toast({ kind: 'success', title: 'Asset updated' });
      }
      setModalMode(null);
      queryClient.invalidateQueries({ queryKey: ['assets'] });
    } catch (err) {
      toast({ kind: 'error', title: 'Save failed', description: (err as Error).message });
    }
  };

  const columns: ColumnDef<AssetItem, unknown>[] = [
    {
      accessorKey: 'asset_code',
      header: 'Asset ID',
      cell: ({ row }) => (
        <span className="font-mono-tech font-semibold text-slate-900 dark:text-white">
          {row.original.asset_code}
        </span>
      ),
    },
    { accessorKey: 'plant_name', header: 'Plant' },
    { accessorKey: 'name', header: 'Asset Name' },
    { accessorKey: 'category', header: 'Category' },
    {
      accessorKey: 'maintenance_state',
      header: 'Maintenance State',
      cell: ({ row }) => <StatusBadge status={row.original.maintenance_state} />,
    },
    { accessorKey: 'active_work_orders', header: 'Active WO' },
    { accessorKey: 'total_work_orders', header: 'Total WO' },
    {
      accessorKey: 'last_event_at',
      header: 'Last Event',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500">
          {formatTimestamp(row.original.last_event_at, displayTimezone)}
        </span>
      ),
    },
    {
      accessorKey: 'updated_at',
      header: 'Last Updated',
      cell: ({ row }) => (
        <span className="text-[11px] text-slate-500">
          {formatTimestamp(row.original.updated_at, displayTimezone)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => navigate(`/assets/${row.original.id}`)}
            title="View full asset page"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5" />
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => openEdit(row.original)}
              title="Edit asset"
              className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const handleExportCsv = () => {
    const rows = assetsQ.data?.items || [];
    exportArrayToCsv(
      'plantpulse-assets.csv',
      ['Asset ID', 'Plant', 'Name', 'Category', 'Maintenance State', 'Active WO', 'Total WO', 'Last Event'],
      rows.map((a) => [
        a.asset_code,
        a.plant_name,
        a.name,
        a.category,
        a.maintenance_state,
        a.active_work_orders,
        a.total_work_orders,
        a.last_event_at || '',
      ])
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Asset Management
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Plant-scoped equipment inventory, maintenance activity history, and metadata.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ExportMenu options={[{ label: 'Export CSV', onClick: handleExportCsv }]} />
          {canEdit && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Asset
            </button>
          )}
        </div>
      </div>

      <FilterBar
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search asset ID, name, or category..."
        onReset={() => {
          setPlantFilter('');
          setStatusFilter('');
          setSearch('');
          setPage(1);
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
          aria-label="Filter by maintenance state"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
        >
          <option value="">All States</option>
          <option value="ACTIVE_MAINTENANCE">Active Maintenance</option>
          <option value="NO_OPEN_WORK_ORDERS">No Open Work Orders</option>
        </select>
      </FilterBar>

      {assetsQ.error ? (
        <ErrorState message={(assetsQ.error as Error).message} onRetry={() => assetsQ.refetch()} />
      ) : (
        <DataTable
          data={assetsQ.data?.items || []}
          columns={columns}
          isLoading={assetsQ.isLoading}
          total={assetsQ.data?.total}
          page={page}
          pageSize={20}
          onPageChange={setPage}
          showColumnToggle
          onRowClick={(asset) => setDrawerAsset(asset)}
        />
      )}

      <DetailDrawer
        open={Boolean(drawerAsset)}
        onClose={() => setDrawerAsset(null)}
        title={drawerAsset ? `${drawerAsset.asset_code} · ${drawerAsset.name}` : ''}
        subtitle={drawerAsset ? `${drawerAsset.plant_name} (${drawerAsset.plant_code})` : ''}
      >
        {drawerAsset && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3">
                <div className="text-slate-500">Maintenance State</div>
                <div className="mt-1"><StatusBadge status={drawerAsset.maintenance_state} /></div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3">
                <div className="text-slate-500">Criticality</div>
                <div className="mt-1"><StatusBadge status={drawerAsset.criticality} /></div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3">
                <div className="text-slate-500">Active Work Orders</div>
                <div className="mt-1 text-base font-bold">{drawerAsset.active_work_orders}</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3">
                <div className="text-slate-500">Total Events</div>
                <div className="mt-1 text-base font-bold">{drawerAsset.event_count}</div>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Note: Maintenance state reflects open work order telemetry and does not independently assert physical equipment availability.
            </p>
            <button
              type="button"
              onClick={() => navigate(`/assets/${drawerAsset.id}`)}
              className="w-full rounded-lg bg-[#2563EB] py-2 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
            >
              Open Full Asset Timeline & Statistics
            </button>
          </div>
        )}
      </DetailDrawer>

      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleSaveAsset}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4"
          >
            <h3 className="text-base font-semibold">
              {modalMode === 'create' ? 'Add Plant-Scoped Asset' : `Edit Asset ${formCode}`}
            </h3>
            {modalMode === 'create' && (
              <>
                <div>
                  <label className="block text-xs font-medium mb-1">Plant</label>
                  <PlantSelector value={formPlantId} onChange={setFormPlantId} includeAllOption={false} />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Asset Code</label>
                  <input
                    required
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    placeholder="e.g. P-18"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  />
                </div>
              </>
            )}
            <div>
              <label className="block text-xs font-medium mb-1">Asset Name</label>
              <input
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <input
                required
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Criticality</label>
              <select
                value={formCriticality}
                onChange={(e) => setFormCriticality(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                Save Asset
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
