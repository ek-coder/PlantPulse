import React from 'react';
import { Building2 } from 'lucide-react';
import { useWorkspace } from '@/context/WorkspaceContext';

interface PlantSelectorProps {
  value?: string;
  onChange?: (val: string) => void;
  includeAllOption?: boolean;
  className?: string;
}

export function PlantSelector({
  value,
  onChange,
  includeAllOption = true,
  className = '',
}: PlantSelectorProps) {
  const { plants, selectedPlantId, setSelectedPlantId } = useWorkspace();
  const currentVal = value !== undefined ? value : selectedPlantId;
  const handleChange = onChange || setSelectedPlantId;

  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <Building2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
      <select
        aria-label="Select plant"
        value={currentVal}
        onChange={(e) => handleChange(e.target.value)}
        className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-7 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
      >
        {includeAllOption && <option value="">All Accessible Plants</option>}
        {plants.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.plant_code})
          </option>
        ))}
      </select>
    </div>
  );
}
