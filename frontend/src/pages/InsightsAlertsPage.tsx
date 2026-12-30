import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lightbulb, SlidersHorizontal, ArrowRight } from 'lucide-react';
import { api, buildQuery } from '@/services/api';
import { AlertItem, InsightItem, WorkspaceSettings } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/context/ToastContext';
import { FilterBar } from '@/components/ui/FilterBar';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { AlertCard } from '@/components/ui/AlertCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';

export function InsightsAlertsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const { selectedPlantId, displayTimezone } = useWorkspace();

  const [plantFilter, setPlantFilter] = useState(selectedPlantId);
  const [severityFilter, setSeverityFilter] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [search, setSearch] = useState('');

  const effectivePlant = plantFilter || selectedPlantId;

  const insightsQ = useQuery({
    queryKey: ['insights', effectivePlant],
    queryFn: () =>
      api.get<{ items: InsightItem[] }>(
        `/alerts/insights${buildQuery({ plant_id: effectivePlant || undefined })}`
      ),
  });

  const alertsQ = useQuery({
    queryKey: ['alerts', effectivePlant, severityFilter, unreadOnly, search],
    queryFn: () =>
      api.get<{ unread_count: number; total: number; items: AlertItem[] }>(
        `/alerts${buildQuery({
          plant_id: effectivePlant || undefined,
          severity: severityFilter || undefined,
          unread_only: unreadOnly || undefined,
          search: search || undefined,
          page_size: 50,
        })}`
      ),
  });

  const settingsQ = useQuery({
    queryKey: ['workspace-settings'],
    queryFn: () => api.get<WorkspaceSettings>('/settings'),
  });

  const canAck = user?.role === 'admin' || user?.role === 'manager';

  const handleAck = async (id: string) => {
    try {
      await api.patch(`/alerts/${id}/acknowledge`);
      toast({ kind: 'success', title: 'Alert acknowledged' });
      queryClient.invalidateQueries({ queryKey: ['alerts'] });
      queryClient.invalidateQueries({ queryKey: ['top-alerts'] });
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to acknowledge', description: (err as Error).message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Insights & Alerts
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Deterministic, rule-based operational intelligence derived strictly from verified plant maintenance telemetry.
          </p>
        </div>
        {user?.role === 'admin' && (
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" /> Configure Rules
          </button>
        )}
      </div>

      {/* Active Rule Thresholds */}
      {settingsQ.data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="text-[11px] text-slate-500">Event Delay Threshold</div>
            <div className="mt-1 text-base font-bold font-mono-tech">
              {settingsQ.data.event_delay_threshold_seconds}s
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="text-[11px] text-slate-500">Long-Running WO Threshold</div>
            <div className="mt-1 text-base font-bold font-mono-tech">
              {settingsQ.data.long_running_wo_hours}h
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="text-[11px] text-slate-500">Duplicate Alert Threshold</div>
            <div className="mt-1 text-base font-bold font-mono-tech">
              {settingsQ.data.duplicate_alert_threshold} event(s)
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="text-[11px] text-slate-500">Min Data Quality Target</div>
            <div className="mt-1 text-base font-bold font-mono-tech">
              {settingsQ.data.quality_score_threshold}%
            </div>
          </div>
        </div>
      )}

      {/* Rule-Based Operational Insights */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold">Operational Intelligence Insights</h2>
        </div>
        {insightsQ.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : !insightsQ.data?.items.length ? (
          <EmptyState title="No notable findings" description="Current operations show no rule triggers." />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {insightsQ.data.items.map((ins) => (
              <div
                key={ins.id}
                onClick={() => navigate(ins.link)}
                className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-3.5 hover:border-blue-300 dark:hover:border-blue-700 cursor-pointer transition-colors"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={ins.severity} />
                    <span className="text-[11px] font-semibold text-slate-500">{ins.category}</span>
                  </div>
                  <p className="text-xs font-medium text-slate-800 dark:text-slate-100">{ins.message}</p>
                </div>
                <ArrowRight className="h-4 w-4 text-slate-400 shrink-0 mt-1" />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Alert Center */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">
            Alert Center ({alertsQ.data?.unread_count ?? 0} unread)
          </h2>
        </div>

        <FilterBar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search alerts..."
          onReset={() => {
            setPlantFilter('');
            setSeverityFilter('');
            setUnreadOnly(false);
            setSearch('');
          }}
        >
          <PlantSelector value={plantFilter} onChange={setPlantFilter} />
          <select
            aria-label="Filter by alert severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
          >
            <option value="">All Severities</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="WARNING">WARNING</option>
            <option value="INFO">INFO</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 px-2 cursor-pointer">
            <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
            Unread only
          </label>
        </FilterBar>

        {alertsQ.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : alertsQ.error ? (
          <ErrorState message={(alertsQ.error as Error).message} onRetry={() => alertsQ.refetch()} />
        ) : !alertsQ.data?.items.length ? (
          <EmptyState title="No alerts match filters" description="All operational alerts have been filtered or cleared." />
        ) : (
          <div className="space-y-2.5">
            {alertsQ.data.items.map((al) => (
              <AlertCard
                key={al.id}
                alert={al}
                timezone={displayTimezone}
                canAcknowledge={canAck}
                onAcknowledge={handleAck}
                onNavigate={(item) => {
                  if (item.related_entity_type === 'event') navigate(`/events?plant_id=${item.plant_id}`);
                  else if (item.related_entity_type === 'work_order') navigate(`/work-orders?plant_id=${item.plant_id}`);
                  else navigate(`/plants/${item.plant_id}`);
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
