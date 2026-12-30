import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/context/ToastContext';
import { AuthProvider } from '@/context/AuthContext';
import { WorkspaceProvider } from '@/context/WorkspaceContext';
import { LoginPage } from '@/pages/LoginPage';
import { OverviewPage } from '@/pages/OverviewPage';
import { AppSidebar } from '@/components/layout/AppSidebar';
import { DataTable } from '@/components/tables/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { DataImportPage } from '@/pages/DataImportPage';

function renderWithProviders(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <MemoryRouter>{ui}</MemoryRouter>
            </WorkspaceProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('PlantPulse Frontend Experience', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders login page with show/hide password toggle', () => {
    renderWithProviders(<LoginPage />);
    expect(screen.getByText('Sign in to PlantPulse')).toBeInTheDocument();
    const pwInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(pwInput.type).toBe('password');
    const toggle = screen.getByLabelText('Show password');
    fireEvent.click(toggle);
    expect(pwInput.type).toBe('text');
    expect(screen.getByText('README.md on GitHub')).toHaveAttribute(
      'href',
      'https://github.com/ek-coder/PlantPulse#development-seed-accounts'
    );
  });

  it('renders all Workspace, Intelligence, and Management navigation items', () => {
    renderWithProviders(
      <AppSidebar
        collapsed={false}
        onToggleCollapse={() => {}}
        mobileOpen={false}
        onCloseMobile={() => {}}
      />
    );
    const navLabels = [
      'Overview',
      'Plant Monitoring',
      'Assets',
      'Work Orders',
      'Analytics',
      'Event Explorer',
      'Data Quality',
      'Insights & Alerts',
      'Data Import',
      'Reports',
      'Settings',
    ];
    for (const label of navLabels) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('renders DataTable with sorting and pagination, plus FilterBar search', () => {
    const onSearch = vi.fn();
    const onPage = vi.fn();
    const data = Array.from({ length: 5 }, (_, i) => ({ id: `WO-${i + 1}`, plant: 'North Plant' }));
    renderWithProviders(
      <>
        <FilterBar search="" onSearchChange={onSearch} searchPlaceholder="Search items..." />
        <DataTable
          data={data}
          columns={[
            { accessorKey: 'id', header: 'ID' },
            { accessorKey: 'plant', header: 'Plant' },
          ]}
          total={25}
          page={1}
          pageSize={5}
          onPageChange={onPage}
        />
      </>
    );

    const searchInput = screen.getByPlaceholderText('Search items...');
    fireEvent.change(searchInput, { target: { value: 'WO-2' } });
    expect(onSearch).toHaveBeenCalledWith('WO-2');

    const nextBtn = screen.getByText('Next');
    fireEvent.click(nextBtn);
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it('renders loading skeletons and error retry state', () => {
    const onRetry = vi.fn();
    renderWithProviders(
      <>
        <LoadingSkeleton rows={2} />
        <ErrorState message="Backend unreachable" onRetry={onRetry} />
      </>
    );
    expect(screen.getByLabelText('Loading')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Backend unreachable');
    fireEvent.click(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders Overview dashboard KPIs from API response', async () => {
    localStorage.setItem('plantpulse_access_token', 'test-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.includes('/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ id: '1', name: 'Admin', email: 'admin@plantpulse.io', role: 'admin', is_active: true, plant_access: [] }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/dashboard/overview')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total_plants: 2,
              monitored_assets: 4,
              active_work_orders: 3,
              completed_work_orders: 4,
              incomplete_work_orders: 0,
              conflict_work_orders: 1,
              total_work_orders: 8,
              total_events: 15,
              data_quality_score: 88.9,
              quality_numerator: 16,
              quality_denominator: 18,
              comparisons: {},
              sparklines: { events: [], open_events: [], close_events: [] },
              last_updated_at: '2026-12-30T10:30:00Z',
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 }));
    });

    renderWithProviders(<OverviewPage />);
    await waitFor(() => {
      expect(screen.getByText('Operations Overview')).toBeInTheDocument();
      expect(screen.getByText('88.9%')).toBeInTheDocument();
    });
  });

  it('renders DataImportPage upload zone', () => {
    renderWithProviders(<DataImportPage />);
    expect(screen.getByText('Data Import & Processing Engine')).toBeInTheDocument();
  });
});
