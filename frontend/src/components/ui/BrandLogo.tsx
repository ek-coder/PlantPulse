import React from 'react';

interface BrandLogoProps {
  collapsed?: boolean;
  darkText?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function BrandLogo({ collapsed = false, darkText = false, size = 'md' }: BrandLogoProps) {
  const iconSizes = {
    sm: 'h-7 w-7',
    md: 'h-8 w-8',
    lg: 'h-10 w-10',
  };

  return (
    <div className="flex items-center gap-2.5 select-none">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 64 64"
        fill="none"
        className={`${iconSizes[size]} shrink-0`}
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="14" fill="#0F172A" stroke="#1E293B" strokeWidth="2" />
        {/* Industrial factory silhouette */}
        <path
          d="M11 49V29L22 23V29L33 23V49H11Z"
          fill="#1E293B"
          stroke="#475569"
          strokeWidth="1.5"
        />
        {/* Chimney / stack */}
        <rect x="39" y="15" width="11" height="34" rx="2" fill="#1E293B" stroke="#475569" strokeWidth="1.5" />
        {/* Pulse waveform */}
        <path
          d="M9 38H19L23.5 27L29.5 44L35.5 22L40.5 38H55"
          stroke="#2563EB"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Active telemetry indicator */}
        <circle cx="55" cy="38" r="3.2" fill="#10B981" />
      </svg>
      {!collapsed && (
        <div className="flex flex-col leading-none">
          <span
            className={`font-semibold tracking-tight ${
              size === 'lg' ? 'text-xl' : 'text-base'
            } ${darkText ? 'text-slate-900 dark:text-white' : 'text-white'}`}
          >
            PlantPulse
          </span>
          <span
            className={`text-[10px] font-medium tracking-wider uppercase mt-0.5 ${
              darkText ? 'text-slate-500 dark:text-slate-400' : 'text-slate-400'
            }`}
          >
            Maintenance Intelligence
          </span>
        </div>
      )}
    </div>
  );
}
