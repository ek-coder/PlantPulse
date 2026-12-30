import React, { useState } from 'react';
import { Download } from 'lucide-react';

interface ExportOption {
  label: string;
  onClick: () => void;
}

export function ExportMenu({ options, label = 'Export' }: { options: ExportOption[]; label?: string }) {
  const [open, setOpen] = useState(false);

  if (options.length === 1) {
    return (
      <button
        type="button"
        onClick={options[0].onClick}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 h-9 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
        {label}
      </button>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 h-9 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
        {label}
      </button>
      {open && (
        <div className="absolute right-0 mt-1.5 z-30 w-44 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1 shadow-lg">
          {options.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => {
                setOpen(false);
                opt.onClick();
              }}
              className="w-full px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
