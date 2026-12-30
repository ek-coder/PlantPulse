import React from 'react';
import { ResponsiveContainer, AreaChart, Area } from 'recharts';
import { ArrowUpRight } from 'lucide-react';

interface MetricCardProps {
  title: string;
  value: string | number;
  description: string;
  icon: React.ReactNode;
  accentColor?: string;
  deltaPct?: number | null;
  sparkline?: Array<{ label: string; value: number }>;
  onClick?: () => void;
  tooltip?: string;
}

export function MetricCard({
  title,
  value,
  description,
  icon,
  accentColor = '#2563EB',
  deltaPct,
  sparkline,
  onClick,
  tooltip,
}: MetricCardProps) {
  const hasSparkline = sparkline && sparkline.length >= 2;

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => e.key === 'Enter' && onClick() : undefined}
      title={tooltip}
      className={`group relative flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs transition-all ${
        onClick
          ? 'cursor-pointer hover:border-blue-300 dark:hover:border-blue-700 hover:shadow-md'
          : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
            {icon}
          </span>
          <span>{title}</span>
        </div>
        {onClick && (
          <ArrowUpRight className="h-4 w-4 text-slate-300 dark:text-slate-600 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" />
        )}
      </div>

      <div className="mt-3 flex items-end justify-between gap-2">
        <div>
          <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {value}
          </div>
          {deltaPct !== undefined && deltaPct !== null && (
            <span
              className={`mt-1 inline-block text-[11px] font-medium ${
                deltaPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
              }`}
            >
              {deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`} vs prior period
            </span>
          )}
        </div>
        {hasSparkline && (
          <div className="h-10 w-20 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={sparkline}>
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke={accentColor}
                  strokeWidth={1.75}
                  fill={accentColor}
                  fillOpacity={0.15}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 truncate" title={description}>
        {description}
      </p>
    </div>
  );
}
