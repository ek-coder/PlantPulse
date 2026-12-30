import React from 'react';
import { Calendar } from 'lucide-react';
import { DatePreset, useWorkspace } from '@/context/WorkspaceContext';

export function DateRangePicker() {
  const { datePreset, setDatePreset, dateFrom, setDateFrom, dateTo, setDateTo } = useWorkspace();

  const applyPreset = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    if (preset === 'custom') return;
    const now = new Date();
    const ms =
      preset === '24h'
        ? 24 * 3600 * 1000
        : preset === '7d'
        ? 7 * 24 * 3600 * 1000
        : 30 * 24 * 3600 * 1000;
    const from = new Date(now.getTime() - ms);
    setDateFrom(from.toISOString().slice(0, 16));
    setDateTo(now.toISOString().slice(0, 16));
  };

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <div className="relative inline-flex items-center">
        <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
        <select
          aria-label="Date range preset"
          value={datePreset}
          onChange={(e) => applyPreset(e.target.value as DatePreset)}
          className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-6 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
        >
          <option value="all">All Event History</option>
          <option value="24h">Last 24 Hours</option>
          <option value="7d">Last 7 Days</option>
          <option value="30d">Last 30 Days</option>
          <option value="custom">Custom UTC Range</option>
        </select>
      </div>
      {datePreset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <input
            type="datetime-local"
            aria-label="Date from"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-700 dark:text-slate-200"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="datetime-local"
            aria-label="Date to"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-700 dark:text-slate-200"
          />
        </div>
      )}
    </div>
  );
}
