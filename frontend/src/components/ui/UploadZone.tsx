import React, { useRef, useState } from 'react';
import { FileSpreadsheet, UploadCloud } from 'lucide-react';

interface UploadZoneProps {
  onFileSelected: (file: File) => void;
  selectedFile: File | null;
  disabled?: boolean;
}

export function UploadZone({ onFileSelected, selectedFile, disabled = false }: UploadZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onFileSelected(files[0]);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!disabled) handleFiles(e.dataTransfer.files);
      }}
      onClick={() => !disabled && inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !disabled) inputRef.current?.click();
      }}
      className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
        disabled
          ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-900'
          : dragging
          ? 'cursor-pointer border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
          : 'cursor-pointer border-slate-300 dark:border-slate-700 hover:border-blue-400 hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".csv,.xlsx,.xls,.json"
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
        disabled={disabled}
      />
      {selectedFile ? (
        <div className="flex flex-col items-center">
          <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{selectedFile.name}</p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {(selectedFile.size / 1024).toFixed(1)} KB · Click or drop another file to replace
          </p>
        </div>
      ) : (
        <div className="flex flex-col items-center">
          <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
            <UploadCloud className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Drop maintenance event feed here, or click to browse
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Supports CSV, XLSX, and JSON (up to 15 MB)
          </p>
        </div>
      )}
    </div>
  );
}
