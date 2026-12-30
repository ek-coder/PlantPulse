export type UserRole = 'admin' | 'manager' | 'analyst' | 'viewer';

export interface PlantAccessSummary {
  plant_id: string;
  plant_code: string;
  plant_name: string;
  plant_role: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  plant_access: PlantAccessSummary[];
}

export interface PlantItem {
  id: string;
  plant_code: string;
  name: string;
  description?: string;
  timezone: string;
  location?: string;
  caller_role: string;
  asset_count: number;
  active_work_orders: number;
  completed_work_orders: number;
  total_work_orders: number;
  total_events: number;
  total_raw_records: number;
  latest_event_at?: string | null;
  data_quality_score: number;
  open_quality_issues: number;
  active_alerts: number;
}

export interface AssetItem {
  id: string;
  plant_id: string;
  plant_code: string;
  plant_name: string;
  asset_code: string;
  name: string;
  category: string;
  criticality: string;
  location_detail?: string;
  metadata_json: Record<string, unknown>;
  maintenance_state: string;
  active_work_orders: number;
  total_work_orders: number;
  event_count: number;
  last_event_at?: string | null;
  last_event_type?: string | null;
  updated_at: string;
}

export interface WorkOrderItem {
  id: string;
  plant_id: string;
  plant_code: string;
  plant_name: string;
  asset_id: string;
  asset_code: string;
  asset_name: string;
  work_order_code: string;
  status: 'OPEN' | 'CLOSED' | 'INCOMPLETE' | 'CONFLICT';
  opened_at?: string | null;
  closed_at?: string | null;
  duration_seconds?: number | null;
  lifecycle_quality: string;
  event_count: number;
  open_event_id?: string | null;
  close_event_id?: string | null;
  intervals: Array<{
    opened_at: string;
    closed_at?: string | null;
    open_event_id?: string | null;
    close_event_id?: string | null;
    duration_seconds?: number | null;
  }>;
  flags: string[];
  updated_at: string;
}

export interface EventItem {
  id: string;
  plant_id: string;
  plant_code: string;
  plant_name: string;
  source_event_id?: string | null;
  asset_code?: string | null;
  work_order_code?: string | null;
  event_type?: string | null;
  occurred_at?: string | null;
  received_at?: string | null;
  arrival_delay_seconds?: number | null;
  is_delayed: boolean;
  is_out_of_order: boolean;
  validation_status: string;
  processing_status: string;
  source_filename?: string;
  ingested_at?: string;
  row_number?: number;
}

export interface DataQualityIssueItem {
  id: string;
  plant_id: string;
  plant_code: string;
  plant_name: string;
  raw_event_id?: string | null;
  source_event_id?: string | null;
  asset_code?: string | null;
  work_order_code?: string | null;
  issue_type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  description: string;
  review_status: 'OPEN' | 'REVIEWED' | 'RESOLVED';
  review_notes?: string | null;
  created_at: string;
  resolved_at?: string | null;
}

export interface AlertItem {
  id: string;
  plant_id: string;
  plant_code: string;
  plant_name: string;
  related_entity_type?: string | null;
  related_entity_id?: string | null;
  alert_type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  is_read: boolean;
  acknowledged_at?: string | null;
  created_at: string;
}

export interface InsightItem {
  id: string;
  category: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  plant_id?: string | null;
  plant_name: string;
  message: string;
  link: string;
}

export interface ReportSummary {
  id: string;
  plant_id: string;
  plant_code: string;
  plant_name: string;
  report_type: string;
  title: string;
  window_from: string;
  as_of: string;
  known_at: string;
  summary: {
    asset_count: number;
    issue_count: number;
    total_downtime_seconds: number;
    open_work_orders: number;
    work_order_count: number;
    visible_events_count: number;
  };
  status: string;
  created_at: string;
}

export interface WorkspaceSettings {
  workspace_name: string;
  default_timezone: string;
  date_format: string;
  default_plant_id?: string | null;
  theme_preference: 'light' | 'dark' | 'system';
  event_delay_threshold_seconds: number;
  long_running_wo_hours: number;
  duplicate_alert_threshold: number;
  quality_score_threshold: number;
  retention_days: number;
  updated_at: string;
}
