export interface AttachmentMeta {
  url: string;
  name: string;
  size?: number;
  ext?: string;
  content_type?: string;
}

export interface Project {
  id: number;
  name: string;
  city: string;
  area_sqm: number;
  house_type: string;
  renovation_mode: string;
  current_phase: string;
  start_date: string;
  total_budget: number;
  config_flags: Record<string, boolean>;
  elevator_dimensions?: Record<string, number>;
  ai_config: Record<string, unknown>;
  webhook_config: Record<string, string | boolean>;
}

export interface AiModelOption {
  id: string;
  label: string;
}

export interface AiUsageSummary {
  today_calls: number;
  today_tokens: number;
  month_calls: number;
  month_tokens: number;
  limits: {
    daily_token_limit: number;
    monthly_token_limit: number;
    daily_call_limit: number;
    max_output_tokens: number;
  };
  recent_logs: {
    id: number;
    feature: string;
    provider: string;
    model: string;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    created_at: string;
  }[];
}

export interface AuthStatus {
  auth_enabled: boolean;
  authenticated: boolean;
  role: "owner" | "member" | null;
  has_member_passcode: boolean;
}

export interface Room {
  id: number;
  project_id: number;
  name: string;
  room_type: string;
  dimensions: Record<string, number>;
  notes: string;
}

export interface ChecklistItem {
  item: string;
  standard: string;
  checked: boolean;
}

export interface Task {
  id: number;
  project_id: number;
  room_id: number | null;
  code: string;
  stage: string;
  title: string;
  status: "pending" | "ready" | "in_progress" | "rectifying" | "accepted" | "skipped";
  order_index: number;
  duration_days: number;
  planned_start: string | null;
  planned_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  design_notes: string;
  materials_spec: string[];
  construction_notes: string;
  acceptance_checklist: ChecklistItem[];
  required_photos: string[];
  requires_hidden_archive: boolean;
  attachments?: AttachmentMeta[];
}

export interface TaskDependency {
  id: number;
  predecessor_id: number;
  successor_id: number;
  dependency_type: string;
  buffer_days: number;
}

export interface ApplianceItem {
  id: number;
  project_id: number;
  room_id: number | null;
  category: string;
  name: string;
  brand_model: string;
  status: string;
  dimensions: Record<string, number>;
  lead_time_days: number;
  buy_timing_note: string;
  install_timing_note: string;
  linked_task_id: number | null;
  install_after_task_id: number | null;
  order_deadline: string | null;
  price_budget: number;
  price_actual: number;
  acceptance_notes: string;
  dimension_check_result: {
    status?: string;
    summary?: string;
    checks?: { level: string; title: string; detail: string }[];
  };
  synced_material_id?: number | null;
  synced_material_total?: number | null;
  synced_material_status?: string | null;
  attachments?: AttachmentMeta[];
}

export interface Inspection {
  id: number;
  task_id: number | null;
  room_id: number | null;
  image_urls: string[];
  attachments?: AttachmentMeta[];
  user_note: string;
  ai_risk_level: "high" | "medium" | "low";
  ai_summary: string;
  ai_findings: {
    title: string;
    severity: string;
    location_hint: string;
    standard_ref: string;
    suggestion: string;
  }[];
  generated_reply_script: string;
  created_at: string;
}

export interface RectificationIssue {
  id: number;
  task_id: number | null;
  room_id: number | null;
  title: string;
  severity: "high" | "medium" | "low";
  description: string;
  suggestion: string;
  status: "open" | "fixed_pending_verify" | "closed";
  before_images: string[];
  verify_images: string[];
  attachments?: AttachmentMeta[];
  due_date?: string | null;
  created_at: string;
  closed_at: string | null;
}

export interface HiddenWorkArchive {
  id: number;
  room_id: number | null;
  stage: string;
  wall_orientation: string;
  title: string;
  image_url: string;
  notes: string;
  tags: string[];
  attachments?: AttachmentMeta[];
  created_at: string;
}

export interface BudgetDuplicateWarning {
  budget_item_id: number;
  budget_item_name: string;
  category: string;
  budget_amount_counted: number;
  matched_type: "material" | "appliance";
  matched_id: number;
  matched_name: string;
  matched_total: number;
  reason: string;
}

export interface BudgetOverview {
  summary: {
    project_total_budget: number;
    total_planned: number;
    total_contract: number;
    total_paid: number;
    total_comparing?: number;
    total_projected?: number;
    total_variation: number;
    over_budget: boolean;
    materials_count?: number;
    active_compare_groups?: number;
    excluded_materials_count?: number;
    eliminated_materials_count?: number;
    smart_home_total?: number;
    smart_home_confirmed?: number;
    smart_home_paid?: number;
    smart_home_count?: number;
  };
  category_rollup?: {
    category: string;
    planned: number;
    confirmed: number;
    budget_confirmed?: number;
    material_confirmed?: number;
    comparing: number;
    paid: number;
  }[];
  duplicate_warnings?: BudgetDuplicateWarning[];
  items: {
    id: number;
    category: string;
    item_name: string;
    budget_amount: number;
    contract_amount: number;
    paid_amount: number;
    is_variation: boolean;
    notes: string;
  }[];
  milestones: {
    id: number;
    title: string;
    amount: number;
    linked_task_id: number | null;
    status: "unpaid" | "blocked_by_issues" | "ready_to_pay" | "paid";
    paid_at: string | null;
  }[];
  audits: {
    id: number;
    title: string;
    source_image_url: string;
    audit_summary: string;
    risk_items: { title: string; severity: string; reason: string; negotiation_tip: string }[];
    attachments?: AttachmentMeta[];
    created_at: string;
  }[];
}

export interface NotificationItem {
  id: number;
  notif_type: string;
  severity: string;
  title: string;
  body: string;
  target_url?: string;
  is_read: boolean;
  sent_channels: string[];
  created_at: string;
}

export interface ShareLink {
  id: number;
  token: string;
  title: string;
  scope_type: string;
  room_id?: number | null;
  task_id?: number | null;
  allow_contractor_upload?: boolean;
  has_passcode?: boolean;
  upload_count?: number;
  expires_at: string;
  created_at: string;
}

export interface KnowledgeDoc {
  id: number;
  project_id: number | null;
  category: string;
  title: string;
  content: string;
  keywords: string[];
}

export interface DesignDocument {
  id: number;
  project_id: number;
  room_id: number | null;
  doc_type: string;
  title: string;
  version: string;
  file_url: string;
  file_name: string;
  specs: Record<string, string>;
  notes: string;
  attachments?: AttachmentMeta[];
  created_at: string;
}

export interface MaterialPriceItem {
  id: number;
  project_id: number;
  room_id: number | null;
  appliance_id?: number | null;
  smart_device_id?: number | null;
  smart_plan_id?: number | null;
  category: string;
  compare_group: string;
  name: string;
  brand_spec: string;
  unit: string;
  quantity: number;
  unit_price: number;
  extra_fee: number;
  total_price: number;
  paid_amount: number;
  status: string;
  included_in_budget: boolean;
  supplier: string;
  notes: string;
  attachments?: AttachmentMeta[];
  created_at: string;
}

export interface RenovationIdea {
  id: number;
  project_id: number;
  room_id: number | null;
  linked_task_id: number | null;
  title: string;
  category: string;
  source: string;
  content: string;
  tags: string[];
  image_urls: string[];
  attachments?: AttachmentMeta[];
  status: string;
  created_at: string;
}

export interface MaterialsResponse {
  summary: {
    total_amount: number;
    confirmed_amount: number;
    comparing_amount?: number;
    total_paid: number;
    by_category: Record<string, number>;
    by_category_confirmed?: Record<string, number>;
    by_category_comparing?: Record<string, number>;
    count: number;
    active_compare_groups?: number;
    excluded_count?: number;
    eliminated_count?: number;
  };
  items: MaterialPriceItem[];
}

export interface SmartHomeScene {
  name: string;
  trigger: string;
  action: string;
}

export interface SmartHomePlan {
  id: number;
  project_id: number;
  room_id: number | null;
  linked_task_id: number | null;
  title: string;
  ecosystem: string;
  wiring_mode: string;
  version: string;
  status: string;
  design_fee: number;
  install_fee: number;
  paid_amount: number;
  included_in_budget: boolean;
  scenes: SmartHomeScene[];
  wiring_requirements: string[];
  image_urls: string[];
  attachments?: AttachmentMeta[];
  notes: string;
  created_at: string;
  synced_material_id?: number | null;
}

export interface SmartHomeDevice {
  id: number;
  project_id: number;
  plan_id: number | null;
  room_id: number | null;
  linked_task_id: number | null;
  category: string;
  compare_group: string;
  name: string;
  brand: string;
  model: string;
  ecosystem: string;
  protocol: string;
  power_type: string;
  unit: string;
  quantity: number;
  unit_price: number;
  install_fee: number;
  total_price: number;
  paid_amount: number;
  status: string;
  included_in_budget: boolean;
  supplier: string;
  image_urls: string[];
  attachments?: AttachmentMeta[];
  specs: Record<string, string>;
  notes: string;
  created_at: string;
  synced_material_id?: number | null;
}

export interface SmartHomeSummary {
  plans_count: number;
  devices_count: number;
  active_devices_count: number;
  total_device_quantity: number;
  plans_fee_total: number;
  total_amount: number;
  confirmed_amount: number;
  comparing_amount: number;
  total_paid: number;
  pending_payment: number;
  budget_planned: number;
  active_compare_groups: number;
  excluded_count: number;
  eliminated_count: number;
  by_brand: Record<string, number>;
  by_category: Record<string, number>;
  by_room: Record<string, number>;
  by_ecosystem_count: Record<string, number>;
}

export interface SmartHomeWiringRadar {
  neutral_wire_total: number;
  neutral_wire_rooms: { room_name: string; count: number; devices: string[] }[];
  outlet_220v_devices: { id: number; name: string; brand: string; room_name: string; quantity: number; unit: string }[];
  poe_devices: { id: number; name: string; brand: string; room_name: string; quantity: number; unit: string }[];
  driver_devices: { id: number; name: string; brand: string; room_name: string; quantity: number; unit: string }[];
  missing_gateway_ecosystems: { ecosystem: string; subdevice_count: number; sample_devices: string[] }[];
}

export interface SmartHomeOverview {
  plans: SmartHomePlan[];
  devices: SmartHomeDevice[];
  summary: SmartHomeSummary;
  wiring_radar: SmartHomeWiringRadar;
}
