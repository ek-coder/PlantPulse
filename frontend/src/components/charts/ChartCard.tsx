import React from 'react';
import { HelpCircle } from 'lucide-react';

interface ChartCardProps {
  title: string;
  subtitle?: string;
  tooltip?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function ChartCard({ title, subtitle, tooltip, actions, children, className = '' }: ChartCardProps) {
  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs ${className}`}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            {tooltip && (
              <span title={tooltip} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-help">
                <HelpCircle className="h-3.5 w-3.5" />
              </span>
            )}
          </div>
          {subtitle && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
          )}
        </div>
        {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
      </div>
      <div>{children}</div>
    </div>
  );
}
