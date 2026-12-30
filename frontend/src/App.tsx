import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/context/ToastContext';
import { WorkspaceProvider } from '@/context/WorkspaceContext';
import { AppLayout } from '@/components/layout/AppLayout';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { LoginPage } from '@/pages/LoginPage';

const OverviewPage = lazy(() => import('@/pages/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const PlantMonitoringPage = lazy(() => import('@/pages/PlantMonitoringPage').then((m) => ({ default: m.PlantMonitoringPage })));
const PlantDetailPage = lazy(() => import('@/pages/PlantDetailPage').then((m) => ({ default: m.PlantDetailPage })));
const AssetsPage = lazy(() => import('@/pages/AssetsPage').then((m) => ({ default: m.AssetsPage })));
const AssetDetailPage = lazy(() => import('@/pages/AssetDetailPage').then((m) => ({ default: m.AssetDetailPage })));
const WorkOrdersPage = lazy(() => import('@/pages/WorkOrdersPage').then((m) => ({ default: m.WorkOrdersPage })));
const AnalyticsPage = lazy(() => import('@/pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const EventExplorerPage = lazy(() => import('@/pages/EventExplorerPage').then((m) => ({ default: m.EventExplorerPage })));
const DataQualityPage = lazy(() => import('@/pages/DataQualityPage').then((m) => ({ default: m.DataQualityPage })));
const InsightsAlertsPage = lazy(() => import('@/pages/InsightsAlertsPage').then((m) => ({ default: m.InsightsAlertsPage })));
const DataImportPage = lazy(() => import('@/pages/DataImportPage').then((m) => ({ default: m.DataImportPage })));
const ReportsPage = lazy(() => import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function FullPageLoader() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#F8FAFC] dark:bg-[#0B1120]">
      <BrandLogo darkText size="lg" />
      <div className="h-1 w-36 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div className="h-full w-1/2 animate-pulse rounded-full bg-blue-600" />
      </div>
    </div>
  );
}

function ProtectedRoutes() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  return <AppLayout />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <BrowserRouter>
                <Suspense fallback={<FullPageLoader />}>
                  <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route element={<ProtectedRoutes />}>
                      <Route path="/" element={<OverviewPage />} />
                      <Route path="/plants" element={<PlantMonitoringPage />} />
                      <Route path="/plants/:id" element={<PlantDetailPage />} />
                      <Route path="/assets" element={<AssetsPage />} />
                      <Route path="/assets/:id" element={<AssetDetailPage />} />
                      <Route path="/work-orders" element={<WorkOrdersPage />} />
                      <Route path="/analytics" element={<AnalyticsPage />} />
                      <Route path="/events" element={<EventExplorerPage />} />
                      <Route path="/data-quality" element={<DataQualityPage />} />
                      <Route path="/insights" element={<InsightsAlertsPage />} />
                      <Route path="/import" element={<DataImportPage />} />
                      <Route path="/reports" element={<ReportsPage />} />
                      <Route path="/settings" element={<SettingsPage />} />
                    </Route>
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </BrowserRouter>
            </WorkspaceProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
