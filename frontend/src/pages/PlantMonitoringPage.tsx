import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Cpu, ClipboardList, Activity, ShieldCheck, ArrowRight, Plus } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/services/api';
import { PlantItem } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/context/ToastContext';
import { ChartCard } from '@/components/charts/ChartCard';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatTimestamp } from '@/utils/format';

export function PlantMonitoringPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { displayTimezone } = useWorkspace();
  const { toast } = useToast();

  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [plantCode, setPlantCode] = useState('');
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');

  const plantsQ = useQuery({
    queryKey: ['plants-monitoring'],
    queryFn: () => api.get<{ items: PlantItem[] }>('/plants'),
  });

  const plants = plantsQ.data?.items || [];

  const compareData = useMemo(() => {
    const active = selectedCompareIds.length > 0
      ? plants.filter((p) => selectedCompareIds.includes(p.id))
      : plants;
    return active.map((p) => ({
      name: p.name,
      active_work_orders: p.active_work_orders,
      completed_work_orders: p.completed_work_orders,
      total_events: p.total_events,
      quality_issues: p.open_quality_issues,
    }));
  }, [plants, selectedCompareIds]);

  const toggleCompare = (id: string) => {
    setSelectedCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreatePlant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/plants', { plant_code: plantCode, name, location, description });
      toast({ kind: 'success', title: 'Plant created', description: `${name} (${plantCode.toUpperCase()}) added.` });
      setCreateOpen(false);
      setPlantCode('');
      setName('');
      setLocation('');
      setDescription('');
      queryClient.invalidateQueries({ queryKey: ['plants-monitoring'] });
      queryClient.invalidateQueries({ queryKey: ['plants'] });
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to create plant', description: (err as Error).message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Plant Monitoring
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Centralized multi-plant operational health, telemetry latency, and comparative performance.
          </p>
        </div>
        {user?.role === 'admin' && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Register Plant
          </button>
        )}
      </div>

      {plantsQ.isLoading ? (
        <LoadingSkeleton rows={6} />
      ) : plantsQ.error ? (
        <ErrorState message={(plantsQ.error as Error).message} onRetry={() => plantsQ.refetch()} />
      ) : plants.length === 0 ? (
        <EmptyState title="No plants assigned" description="Your account currently has no accessible industrial plants." />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {plants.map((plant) => {
              const selectedForCompare = selectedCompareIds.includes(plant.id);
              return (
                <div
                  key={plant.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs hover:shadow-md transition-shadow"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                          <Building2 className="h-5 w-5" />
                        </div>
                        <div>
                          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{plant.name}</h2>
                          <span className="font-mono-tech text-[11px] font-medium text-slate-500">
                            ID: {plant.plant_code} · Role: {plant.caller_role.toUpperCase()}
                          </span>
                        </div>
                      </div>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedForCompare}
                          onChange={() => toggleCompare(plant.id)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        Compare
                      </label>
                    </div>

                    {plant.description && (
                      <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        {plant.description}
                      </p>
                    )}

                    <div className="mt-4 grid grid-cols-2 gap-2.5">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                          <Cpu className="h-3.5 w-3.5" /> Assets
                        </div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                          {plant.asset_count}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                          <ClipboardList className="h-3.5 w-3.5 text-blue-500" /> Active / Done WO
                        </div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                          {plant.active_work_orders} / {plant.completed_work_orders}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                          <Activity className="h-3.5 w-3.5 text-indigo-500" /> Total Events
                        </div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                          {plant.total_events}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Quality Score
                        </div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                          {plant.data_quality_score}%
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-3">
                    <span className="text-[11px] text-slate-400">
                      Latest: {formatTimestamp(plant.latest_event_at, displayTimezone)}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate(`/plants/${plant.id}`)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      View Plant <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <ChartCard
            title="Multi-Plant Operational Comparison"
            subtitle={
              selectedCompareIds.length > 0
                ? `Comparing ${selectedCompareIds.length} selected plant(s)`
                : 'Comparing all accessible plants'
            }
          >
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={compareData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.5} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="total_events" name="Valid Events" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="active_work_orders" name="Active Work Orders" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="completed_work_orders" name="Completed Work Orders" fill="#10B981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="quality_issues" name="Open Quality Issues" fill="#EF4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </>
      )}

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleCreatePlant}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Register New Plant</h3>
            <div>
              <label className="block text-xs font-medium mb-1">Plant Code</label>
              <input
                required
                value={plantCode}
                onChange={(e) => setPlantCode(e.target.value)}
                placeholder="e.g. EAST"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Plant Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. East Plant"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Location</label>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Sector C · Industrial Park"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Description</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                Create Plant
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
