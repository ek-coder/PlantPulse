import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronRight, Menu, Search, User as UserIcon, LogOut, Settings } from 'lucide-react';
import { api } from '@/services/api';
import { AlertItem } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { PlantSelector } from '@/components/ui/PlantSelector';
import { DateRangePicker } from '@/components/ui/DateRangePicker';
import { StatusBadge } from '@/components/ui/StatusBadge';

const ROUTE_LABELS: Record<string, string> = {
  '': 'Overview',
  plants: 'Plant Monitoring',
  assets: 'Assets',
  'work-orders': 'Work Orders',
  analytics: 'Analytics',
  events: 'Event Explorer',
  'data-quality': 'Data Quality',
  insights: 'Insights & Alerts',
  import: 'Data Import',
  reports: 'Reports',
  settings: 'Settings',
};

export function TopNavigation({ onOpenMobileMenu }: { onOpenMobileMenu: () => void }) {
  const { user, logout } = useAuth();
  const { setSearchOpen, selectedPlantId } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const segments = location.pathname.split('/').filter(Boolean);

  const { data: alertsData } = useQuery({
    queryKey: ['top-alerts', selectedPlantId],
    queryFn: () =>
      api.get<{ unread_count: number; items: AlertItem[] }>(
        `/alerts?page_size=6${selectedPlantId ? `&plant_id=${selectedPlantId}` : ''}`
      ),
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });

  const markRead = async (id: string) => {
    await api.patch(`/alerts/${id}/read`);
    queryClient.invalidateQueries({ queryKey: ['top-alerts'] });
    queryClient.invalidateQueries({ queryKey: ['alerts'] });
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm px-4 lg:px-6 no-print">
      {/* Left: Mobile toggle + Breadcrumbs */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-xs">
          <Link to="/" className="font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
            PlantPulse
          </Link>
          {segments.length === 0 ? (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-semibold text-slate-900 dark:text-white">Overview</span>
            </>
          ) : (
            segments.map((seg, i) => {
              const label = ROUTE_LABELS[seg] || seg;
              const to = '/' + segments.slice(0, i + 1).join('/');
              const isLast = i === segments.length - 1;
              return (
                <React.Fragment key={to}>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                  {isLast ? (
                    <span className="font-semibold text-slate-900 dark:text-white truncate max-w-[160px]">
                      {label}
                    </span>
                  ) : (
                    <Link
                      to={to}
                      className="font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    >
                      {label}
                    </Link>
                  )}
                </React.Fragment>
              );
            })
          )}
        </nav>
      </div>

      {/* Right: Global Search, Plant Selector, Date Range, Notifications, Profile */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 text-xs text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Search...</span>
          <kbd className="hidden md:inline rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium">
            Ctrl K
          </kbd>
        </button>

        <div className="hidden md:block">
          <PlantSelector />
        </div>
        <div className="hidden xl:block">
          <DateRangePicker />
        </div>

        {/* Notification Center */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setNotifOpen((v) => !v);
              setProfileOpen(false);
            }}
            aria-label="Notification center"
            className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Bell className="h-4 w-4" />
            {(alertsData?.unread_count || 0) > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                {alertsData?.unread_count}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-40">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Operational Alerts ({alertsData?.unread_count || 0} unread)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    navigate('/insights');
                  }}
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  View all
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {(alertsData?.items || []).length === 0 ? (
                  <p className="p-4 text-center text-xs text-slate-400">No alerts recorded.</p>
                ) : (
                  alertsData?.items.map((al) => (
                    <div
                      key={al.id}
                      onClick={() => {
                        markRead(al.id);
                        setNotifOpen(false);
                        navigate('/insights');
                      }}
                      className="p-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {al.title}
                        </span>
                        <StatusBadge status={al.severity} />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                        {al.message}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Profile Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setProfileOpen((v) => !v);
              setNotifOpen(false);
            }}
            aria-label="User profile menu"
            className="flex h-9 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <UserIcon className="h-3.5 w-3.5 text-slate-500" />
            <span className="hidden sm:inline max-w-[120px] truncate">{user?.name}</span>
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1.5 shadow-xl z-40">
              <div className="border-b border-slate-100 dark:border-slate-800 px-3.5 py-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user?.name}</p>
                <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>
                <span className="mt-1 inline-block rounded bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700 dark:text-blue-300">
                  {user?.role}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  navigate('/settings');
                }}
                className="flex w-full items-center gap-2 px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5" /> Workspace Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  logout();
                }}
                className="flex w-full items-center gap-2 px-3.5 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
