import React, { createContext, useContext, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { PlantItem } from '@/types';
import { useAuth } from './AuthContext';

export type DatePreset = 'all' | '24h' | '7d' | '30d' | 'custom';

interface WorkspaceContextValue {
  plants: PlantItem[];
  selectedPlantId: string;
  setSelectedPlantId: (id: string) => void;
  datePreset: DatePreset;
  setDatePreset: (p: DatePreset) => void;
  dateFrom: string;
  setDateFrom: (v: string) => void;
  dateTo: string;
  setDateTo: (v: string) => void;
  displayTimezone: string;
  setDisplayTimezone: (tz: string) => void;
  searchOpen: boolean;
  setSearchOpen: (v: boolean) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [selectedPlantId, setSelectedPlantId] = useState<string>('');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [displayTimezone, setDisplayTimezone] = useState<string>(
    () => localStorage.getItem('plantpulse_tz') || 'UTC'
  );
  const [searchOpen, setSearchOpen] = useState(false);

  const { data } = useQuery({
    queryKey: ['plants', user?.id],
    queryFn: () => api.get<{ items: PlantItem[] }>('/plants'),
    enabled: Boolean(user),
    staleTime: 30_000,
  });

  const handleSetTz = (tz: string) => {
    setDisplayTimezone(tz);
    localStorage.setItem('plantpulse_tz', tz);
  };

  return (
    <WorkspaceContext.Provider
      value={{
        plants: data?.items || [],
        selectedPlantId,
        setSelectedPlantId,
        datePreset,
        setDatePreset,
        dateFrom,
        setDateFrom,
        dateTo,
        setDateTo,
        displayTimezone,
        setDisplayTimezone: handleSetTz,
        searchOpen,
        setSearchOpen,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}
