import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, ArrowRight, ShieldCheck, KeyRound } from 'lucide-react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';

export function LoginPage() {
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showResetInfo, setShowResetInfo] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      toast({ kind: 'success', title: 'Signed in to PlantPulse' });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-[#F8FAFC] dark:bg-[#0B1120]">
      {/* Left: Industrial Abstract Panel */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#0F172A] p-12 text-white">
        <div className="relative z-10">
          <BrandLogo size="lg" />
        </div>

        {/* Geometric Industrial Telemetry Illustration */}
        <div className="relative z-10 my-auto max-w-lg">
          <div className="mb-8 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 backdrop-blur-xs">
            <svg viewBox="0 0 420 180" className="w-full h-auto" aria-hidden="true">
              <defs>
                <linearGradient id="pulseGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#2563EB" />
                  <stop offset="100%" stopColor="#10B981" />
                </linearGradient>
              </defs>
              {/* Subtle grid */}
              <g stroke="#1E293B" strokeWidth="1">
                <line x1="0" y1="45" x2="420" y2="45" />
                <line x1="0" y1="90" x2="420" y2="90" />
                <line x1="0" y1="135" x2="420" y2="135" />
                <line x1="70" y1="0" x2="70" y2="180" />
                <line x1="140" y1="0" x2="140" y2="180" />
                <line x1="210" y1="0" x2="210" y2="180" />
                <line x1="280" y1="0" x2="280" y2="180" />
                <line x1="350" y1="0" x2="350" y2="180" />
              </g>
              {/* Geometric facility blocks */}
              <rect x="28" y="105" width="48" height="55" rx="4" fill="#1E293B" stroke="#334155" />
              <rect x="86" y="80" width="54" height="80" rx="4" fill="#1E293B" stroke="#334155" />
              <rect x="150" y="95" width="40" height="65" rx="4" fill="#1E293B" stroke="#334155" />
              <rect x="290" y="75" width="56" height="85" rx="4" fill="#1E293B" stroke="#334155" />
              <rect x="356" y="110" width="38" height="50" rx="4" fill="#1E293B" stroke="#334155" />
              {/* Pulse line */}
              <path
                d="M16 95 H115 L136 52 L162 128 L194 34 L222 110 L248 68 L268 95 H404"
                fill="none"
                stroke="url(#pulseGrad)"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="194" cy="34" r="5" fill="#2563EB" />
              <circle cx="404" cy="95" r="4.5" fill="#10B981" />
            </svg>
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-white">
            Operational clarity across every plant and asset.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">
            Ingest maintenance event streams, reconcile out-of-order arrivals, isolate conflicting identifiers,
            and produce auditable point-in-time operational intelligence.
          </p>

          <div className="mt-8 grid grid-cols-3 gap-4 border-t border-slate-800 pt-6">
            <div>
              <div className="text-xs font-semibold text-white">Plant-Scoped</div>
              <div className="mt-0.5 text-[11px] text-slate-400">Strict multi-site isolation</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-white">Deterministic Replay</div>
              <div className="mt-0.5 text-[11px] text-slate-400">Time-travel knowledge cutoffs</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-white">Audit Ready</div>
              <div className="mt-0.5 text-[11px] text-slate-400">Zero silent record loss</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          <span>Role-based access control · Encrypted session tokens</span>
        </div>
      </div>

      {/* Right: Sign-In Form */}
      <div className="flex flex-col items-center justify-center px-6 py-12">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden mb-6">
            <BrandLogo darkText size="lg" />
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 shadow-sm">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Sign in to PlantPulse
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Enter your workspace credentials to access plant operations.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Work Email
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.io"
                    className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowResetInfo((v) => !v)}
                    className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-10 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {showResetInfo && (
                <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2">
                  <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium">Password Recovery</p>
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      Signed-in users can rotate passwords under <strong>Settings → Account Security</strong>.
                      If locked out, contact your workspace Administrator to reset your credentials.
                    </p>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {submitting ? 'Signing in...' : 'Sign In'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </form>

            <div className="mt-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2.5 text-center text-[11px] text-slate-500 dark:text-slate-400">
              Demo user IDs and passwords are documented in the{' '}
              <a
                href="https://github.com/ek-coder/PlantPulse#development-seed-accounts"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                README.md on GitHub
              </a>
              .
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
