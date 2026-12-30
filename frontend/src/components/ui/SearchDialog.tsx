import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, ClipboardList, Cpu, Activity, Bell, Search, X } from 'lucide-react';
import { api } from '@/services/api';
import { useWorkspace } from '@/context/WorkspaceContext';

interface SearchResultPayload {
  plants: Array<{ id: string; plant_code: string; name: string }>;
  assets: Array<{ id: string; asset_code: string; name: string; plant_name: string }>;
  work_orders: Array<{ id: string; work_order_code: string; status: string; asset_code: string; plant_name: string }>;
  events: Array<{ id: string; source_event_id: string; event_type: string; asset_code: string; plant_name: string }>;
  alerts: Array<{ id: string; title: string; severity: string; plant_name: string }>;
}

export function SearchDialog() {
  const { searchOpen, setSearchOpen } = useWorkspace();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 200);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(!searchOpen);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [searchOpen, setSearchOpen]);

  const { data, isFetching } = useQuery({
    queryKey: ['global-search', debounced],
    queryFn: ({ signal }) =>
      api.get<SearchResultPayload>(`/search?q=${encodeURIComponent(debounced)}`, signal),
    enabled: searchOpen && debounced.length >= 1,
  });

  const flatItems = useMemo(() => {
    if (!data) return [];
    const list: Array<{ key: string; category: string; label: string; sub: string; route: string; icon: React.ReactNode }> = [];
    data.plants.forEach((p) =>
      list.push({
        key: `pl-${p.id}`,
        category: 'Plants',
        label: `${p.name} (${p.plant_code})`,
        sub: 'Plant Monitoring',
        route: `/plants/${p.id}`,
        icon: <Building2 className="h-4 w-4 text-blue-500" />,
      })
    );
    data.assets.forEach((a) =>
      list.push({
        key: `as-${a.id}`,
        category: 'Assets',
        label: `${a.asset_code} · ${a.name}`,
        sub: a.plant_name,
        route: `/assets/${a.id}`,
        icon: <Cpu className="h-4 w-4 text-emerald-500" />,
      })
    );
    data.work_orders.forEach((w) =>
      list.push({
        key: `wo-${w.id}`,
        category: 'Work Orders',
        label: `${w.work_order_code} (${w.status})`,
        sub: `${w.plant_name} · ${w.asset_code}`,
        route: `/work-orders?wo=${w.id}`,
        icon: <ClipboardList className="h-4 w-4 text-amber-500" />,
      })
    );
    data.events.forEach((ev) =>
      list.push({
        key: `ev-${ev.id}`,
        category: 'Events',
        label: `${ev.source_event_id} · ${ev.event_type}`,
        sub: `${ev.plant_name} · ${ev.asset_code}`,
        route: `/events?event=${ev.id}`,
        icon: <Activity className="h-4 w-4 text-indigo-500" />,
      })
    );
    data.alerts.forEach((al) =>
      list.push({
        key: `al-${al.id}`,
        category: 'Alerts',
        label: al.title,
        sub: `${al.plant_name} · ${al.severity}`,
        route: `/insights`,
        icon: <Bell className="h-4 w-4 text-red-500" />,
      })
    );
    return list;
  }, [data]);

  useEffect(() => {
    setActiveIndex(0);
  }, [flatItems.length]);

  if (!searchOpen) return null;

  const handleSelect = (route: string) => {
    setSearchOpen(false);
    setQuery('');
    navigate(route);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, flatItems.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && flatItems[activeIndex]) {
      e.preventDefault();
      handleSelect(flatItems[activeIndex].route);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 pt-20 px-4 backdrop-blur-[1px]">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search plants, assets (P-17), work orders (WO-42), events (E13), or alerts..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close global search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {!debounced && (
            <p className="px-3 py-6 text-center text-xs text-slate-400">
              Type an identifier or keyword to search across your authorized plants. Use ↑↓ and Enter to navigate.
            </p>
          )}
          {debounced && isFetching && (
            <p className="px-3 py-6 text-center text-xs text-slate-400">Searching...</p>
          )}
          {debounced && !isFetching && flatItems.length === 0 && (
            <p className="px-3 py-6 text-center text-xs text-slate-400">
              No matching records found for "{debounced}".
            </p>
          )}
          {flatItems.map((item, idx) => (
            <button
              key={item.key}
              type="button"
              onClick={() => handleSelect(item.route)}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left transition-colors cursor-pointer ${
                idx === activeIndex
                  ? 'bg-blue-50 dark:bg-blue-950/50'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                {item.icon}
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                    {item.label}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {item.sub}
                  </div>
                </div>
              </div>
              <span className="ml-2 shrink-0 rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                {item.category}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
