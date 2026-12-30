import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, UserPlus, KeyRound, Shield } from 'lucide-react';
import { api } from '@/services/api';
import { User, WorkspaceSettings } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/context/ToastContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { formatTimestamp } from '@/utils/format';

export function SettingsPage() {
  const { user } = useAuth();
  const { setTheme } = useTheme();
  const { plants, displayTimezone, setDisplayTimezone } = useWorkspace();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const isAdmin = user?.role === 'admin';

  const settingsQ = useQuery({
    queryKey: ['workspace-settings'],
    queryFn: () => api.get<WorkspaceSettings>('/settings'),
  });

  const usersQ = useQuery({
    queryKey: ['users-admin'],
    queryFn: () => api.get<{ items: User[] }>('/users'),
    enabled: isAdmin,
  });

  const auditQ = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () =>
      api.get<{
        items: Array<{
          id: string;
          user_email: string;
          action: string;
          entity_type: string;
          entity_id?: string;
          timestamp: string;
        }>;
      }>('/audit-logs'),
    enabled: isAdmin || user?.role === 'manager',
  });

  const [wsName, setWsName] = useState('');
  const [defaultTz, setDefaultTz] = useState('UTC');
  const [delayThreshold, setDelayThreshold] = useState(300);
  const [woHours, setWoHours] = useState(24);
  const [dupThresh, setDupThresh] = useState(1);
  const [qualityTarget, setQualityTarget] = useState(90);
  const [retentionDays, setRetentionDays] = useState(365);

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');

  const [newUserOpen, setNewUserOpen] = useState(false);
  const [nuName, setNuName] = useState('');
  const [nuEmail, setNuEmail] = useState('');
  const [nuPassword, setNuPassword] = useState('');
  const [nuRole, setNuRole] = useState<'admin' | 'manager' | 'analyst' | 'viewer'>('viewer');
  const [nuPlantId, setNuPlantId] = useState('');

  useEffect(() => {
    if (settingsQ.data) {
      setWsName(settingsQ.data.workspace_name);
      setDefaultTz(settingsQ.data.default_timezone);
      setDelayThreshold(settingsQ.data.event_delay_threshold_seconds);
      setWoHours(settingsQ.data.long_running_wo_hours);
      setDupThresh(settingsQ.data.duplicate_alert_threshold);
      setQualityTarget(settingsQ.data.quality_score_threshold);
      setRetentionDays(settingsQ.data.retention_days);
    }
  }, [settingsQ.data]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.patch('/settings', {
        workspace_name: wsName,
        default_timezone: defaultTz,
        event_delay_threshold_seconds: Number(delayThreshold),
        long_running_wo_hours: Number(woHours),
        duplicate_alert_threshold: Number(dupThresh),
        quality_score_threshold: Number(qualityTarget),
        retention_days: Number(retentionDays),
      });
      toast({ kind: 'success', title: 'Workspace & processing settings saved' });
      queryClient.invalidateQueries();
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to save settings', description: (err as Error).message });
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/auth/password-reset', { current_password: currentPw, new_password: newPw });
      toast({ kind: 'success', title: 'Password updated' });
      setCurrentPw('');
      setNewPw('');
    } catch (err) {
      toast({ kind: 'error', title: 'Password update failed', description: (err as Error).message });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/users', {
        name: nuName,
        email: nuEmail,
        password: nuPassword,
        role: nuRole,
        plant_assignments:
          nuRole === 'admin' || !nuPlantId
            ? []
            : [{ plant_id: nuPlantId, plant_role: nuRole }],
      });
      toast({ kind: 'success', title: 'User account created' });
      setNewUserOpen(false);
      setNuName('');
      setNuEmail('');
      setNuPassword('');
      queryClient.invalidateQueries({ queryKey: ['users-admin'] });
    } catch (err) {
      toast({ kind: 'error', title: 'Failed to create user', description: (err as Error).message });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Workspace & Processing Settings
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Configure display preferences, ingestion anomaly thresholds, user access roles, and security.
        </p>
      </div>

      {/* User Display Preferences */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="text-sm font-semibold">Display Preferences</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium mb-1">Display Timezone (Timestamps stored in UTC)</label>
            <select
              value={displayTimezone}
              onChange={(e) => setDisplayTimezone(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
            >
              <option value="UTC">UTC (Coordinated Universal Time)</option>
              <option value="America/Los_Angeles">America/Los_Angeles (PT)</option>
              <option value="America/New_York">America/New_York (ET)</option>
              <option value="Europe/London">Europe/London (GMT/BST)</option>
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Interface Theme</label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 h-9 text-xs font-medium cursor-pointer"
              >
                Light Mode
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 h-9 text-xs font-medium cursor-pointer"
              >
                Dark Mode
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Admin Processing Rules */}
      {settingsQ.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Processing & Alert Rules</h2>
            {!isAdmin && <StatusBadge status="INFO" label="Admin Only" />}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <div>
              <label className="block font-medium mb-1">Workspace Name</label>
              <input
                disabled={!isAdmin}
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Event Delay Threshold (seconds)</label>
              <input
                type="number"
                disabled={!isAdmin}
                value={delayThreshold}
                onChange={(e) => setDelayThreshold(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Long-Running WO Threshold (hours)</label>
              <input
                type="number"
                disabled={!isAdmin}
                value={woHours}
                onChange={(e) => setWoHours(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Duplicate Alert Threshold</label>
              <input
                type="number"
                disabled={!isAdmin}
                value={dupThresh}
                onChange={(e) => setDupThresh(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Quality Score Target (%)</label>
              <input
                type="number"
                disabled={!isAdmin}
                value={qualityTarget}
                onChange={(e) => setQualityTarget(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Retention Window (days)</label>
              <input
                type="number"
                disabled={!isAdmin}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
              />
            </div>
          </div>
          {isAdmin && (
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" /> Save Configuration
              </button>
            </div>
          )}
        </form>
      )}

      {/* Account Security */}
      <form
        onSubmit={handlePasswordReset}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-blue-600" />
          <h2 className="text-sm font-semibold">Account Security & Password Update</h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 max-w-xl text-xs">
          <div>
            <label className="block font-medium mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">New Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3"
            />
          </div>
        </div>
        <button
          type="submit"
          className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          Update Password
        </button>
      </form>

      {/* Admin User Management */}
      {isAdmin && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-semibold">User & Plant-Access Management</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setNuPlantId(plants[0]?.id || '');
                setNewUserOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" /> Add User
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2">Assigned Plants</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(usersQ.data?.items || []).map((u) => (
                  <tr key={u.id}>
                    <td className="py-2 pr-3 font-medium">{u.name}</td>
                    <td className="py-2 pr-3 font-mono-tech">{u.email}</td>
                    <td className="py-2 pr-3"><StatusBadge status="INFO" label={u.role} /></td>
                    <td className="py-2 text-[11px] text-slate-500">
                      {u.role === 'admin'
                        ? 'All Plants (Global Admin)'
                        : u.plant_access.map((pa) => `${pa.plant_code} (${pa.plant_role})`).join(', ') || 'None'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audit Log */}
      {(isAdmin || user?.role === 'manager') && auditQ.data && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-sm font-semibold">Recent Security & Audit Trail</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Timestamp</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditQ.data.items.slice(0, 12).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 text-[11px] text-slate-500">{formatTimestamp(log.timestamp, displayTimezone)}</td>
                    <td className="py-2 pr-3 font-mono-tech">{log.user_email}</td>
                    <td className="py-2 pr-3 font-semibold">{log.action}</td>
                    <td className="py-2 font-mono-tech text-[11px]">{log.entity_type} {log.entity_id || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {newUserOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleCreateUser}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-3 text-xs"
          >
            <h3 className="text-base font-semibold">Create Workspace User</h3>
            <input required placeholder="Full name" value={nuName} onChange={(e) => setNuName(e.target.value)} className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3" />
            <input required type="email" placeholder="Email" value={nuEmail} onChange={(e) => setNuEmail(e.target.value)} className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3" />
            <input required type="password" minLength={8} placeholder="Initial password (min 8 chars)" value={nuPassword} onChange={(e) => setNuPassword(e.target.value)} className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3" />
            <select value={nuRole} onChange={(e) => setNuRole(e.target.value as typeof nuRole)} className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5">
              <option value="viewer">Viewer</option>
              <option value="analyst">Analyst</option>
              <option value="manager">Maintenance Manager</option>
              <option value="admin">Administrator</option>
            </select>
            {nuRole !== 'admin' && (
              <select value={nuPlantId} onChange={(e) => setNuPlantId(e.target.value)} className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5">
                {plants.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.plant_code})</option>
                ))}
              </select>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setNewUserOpen(false)} className="rounded-lg border px-3 py-1.5 cursor-pointer">Cancel</button>
              <button type="submit" className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-white cursor-pointer">Create User</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
