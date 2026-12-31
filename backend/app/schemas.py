from datetime import date, datetime
from pydantic import BaseModel, ConfigDict, Field, field_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class AttachmentsOutMixin(ORMModel):
    attachments: list[dict] = Field(default_factory=list)

    @field_validator("attachments", mode="before")
    @classmethod
    def _coerce_attachments(cls, v):
        return v or []


# --- Project & Room ---
class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    city: str = "上海"
    area_sqm: float = 95.0
    house_type: str = "毛坯新房"
    renovation_mode: str = "半包"
    current_phase: str = "量房设计中"
    start_date: date = Field(default_factory=date.today)
    total_budget: float = 200000.0
    config_flags: dict = Field(default_factory=lambda: {
        "has_central_ac": False,
        "has_fresh_air": False,
        "has_floor_heating": False,
        "has_water_purifier": True,
        "has_smart_home": True,
        "has_no_main_light": True,
        "has_custom_cabinets": True,
        "has_balcony_window": True,
    })
    elevator_dimensions: dict = Field(default_factory=dict)


class ProjectUpdate(BaseModel):
    name: str | None = None
    city: str | None = None
    area_sqm: float | None = None
    house_type: str | None = None
    renovation_mode: str | None = None
    current_phase: str | None = None
    start_date: date | None = None
    total_budget: float | None = None
    config_flags: dict | None = None
    elevator_dimensions: dict | None = None
    ai_config: dict | None = None
    webhook_config: dict | None = None


class ProjectOut(ORMModel):
    id: int
    name: str
    city: str
    area_sqm: float
    house_type: str
    renovation_mode: str
    current_phase: str
    start_date: date
    total_budget: float
    config_flags: dict
    elevator_dimensions: dict = Field(default_factory=dict)
    ai_config: dict
    webhook_config: dict
    created_at: datetime

    @field_validator("elevator_dimensions", mode="before")
    @classmethod
    def _coerce_elevator_dims(cls, v):
        return v or {}


class RoomCreate(BaseModel):
    name: str
    room_type: str = "通用"
    dimensions: dict = Field(default_factory=dict)
    notes: str = ""


class RoomUpdate(BaseModel):
    name: str | None = None
    room_type: str | None = None
    dimensions: dict | None = None
    notes: str | None = None


class RoomOut(ORMModel):
    id: int
    project_id: int
    name: str
    room_type: str
    dimensions: dict
    notes: str


# --- Task & Dependency ---
class TaskCreate(BaseModel):
    room_id: int | None = None
    stage: str
    title: str
    duration_days: int = 3
    design_notes: str = ""
    materials_spec: list = Field(default_factory=list)
    construction_notes: str = ""
    acceptance_checklist: list = Field(default_factory=list)
    required_photos: list = Field(default_factory=list)
    requires_hidden_archive: bool = False
    predecessor_ids: list[int] = Field(default_factory=list)
    buffer_days: int = 0


class TaskUpdate(BaseModel):
    room_id: int | None = None
    stage: str | None = None
    title: str | None = None
    status: str | None = None
    duration_days: int | None = None
    planned_start: date | None = None
    planned_end: date | None = None
    actual_start: date | None = None
    actual_end: date | None = None
    design_notes: str | None = None
    materials_spec: list | None = None
    construction_notes: str | None = None
    acceptance_checklist: list | None = None
    required_photos: list | None = None
    requires_hidden_archive: bool | None = None
    predecessor_ids: list[int] | None = None
    attachments: list[dict] | None = None


class TaskOut(AttachmentsOutMixin):
    id: int
    project_id: int
    room_id: int | None
    code: str
    stage: str
    title: str
    status: str
    order_index: int
    duration_days: int
    planned_start: date | None
    planned_end: date | None
    actual_start: date | None
    actual_end: date | None
    design_notes: str
    materials_spec: list
    construction_notes: str
    acceptance_checklist: list
    required_photos: list
    requires_hidden_archive: bool


class TaskDependencyOut(ORMModel):
    id: int
    project_id: int
    predecessor_id: int
    successor_id: int
    dependency_type: str
    buffer_days: int


# --- Appliances & Furniture ---
class ApplianceCreate(BaseModel):
    room_id: int | None = None
    category: str = "大家电"
    name: str
    brand_model: str = ""
    status: str = "shortlisted"
    dimensions: dict = Field(default_factory=dict)
    lead_time_days: int = 7
    buy_timing_note: str = ""
    install_timing_note: str = ""
    linked_task_id: int | None = None
    install_after_task_id: int | None = None
    price_budget: float = 0.0
    price_actual: float = 0.0
    acceptance_notes: str = ""


class ApplianceUpdate(BaseModel):
    room_id: int | None = None
    category: str | None = None
    name: str | None = None
    brand_model: str | None = None
    status: str | None = None
    dimensions: dict | None = None
    lead_time_days: int | None = None
    buy_timing_note: str | None = None
    install_timing_note: str | None = None
    linked_task_id: int | None = None
    install_after_task_id: int | None = None
    price_budget: float | None = None
    price_actual: float | None = None
    acceptance_notes: str | None = None
    attachments: list[dict] | None = None


class ApplianceOut(AttachmentsOutMixin):
    id: int
    project_id: int
    room_id: int | None
    category: str
    name: str
    brand_model: str
    status: str
    dimensions: dict
    lead_time_days: int
    buy_timing_note: str
    install_timing_note: str
    linked_task_id: int | None
    install_after_task_id: int | None
    order_deadline: date | None
    price_budget: float
    price_actual: float
    acceptance_notes: str
    dimension_check_result: dict
    synced_material_id: int | None = None
    synced_material_total: float | None = None
    synced_material_status: str | None = None


# --- Inspection & Rectification ---
class InspectionOut(AttachmentsOutMixin):
    id: int
    project_id: int
    task_id: int | None
    room_id: int | None
    image_urls: list
    user_note: str
    ai_risk_level: str
    ai_summary: str
    ai_findings: list
    generated_reply_script: str
    created_at: datetime


class RectificationCreate(BaseModel):
    task_id: int | None = None
    room_id: int | None = None
    inspection_id: int | None = None
    title: str
    severity: str = "medium"
    description: str = ""
    suggestion: str = ""
    before_images: list = Field(default_factory=list)
    due_date: date | None = None


class RectificationUpdate(BaseModel):
    title: str | None = None
    room_id: int | None = None
    task_id: int | None = None
    status: str | None = None
    severity: str | None = None
    description: str | None = None
    suggestion: str | None = None
    due_date: date | None = None
    verify_images: list | None = None
    attachments: list[dict] | None = None


class RectificationOut(AttachmentsOutMixin):
    id: int
    project_id: int
    task_id: int | None
    room_id: int | None
    inspection_id: int | None
    title: str
    severity: str
    description: str
    suggestion: str
    status: str
    before_images: list
    verify_images: list
    due_date: date | None
    created_at: datetime
    closed_at: datetime | None


# --- Quick Note ---
class QuickNoteRequest(BaseModel):
    text: str
    image_urls: list[str] = Field(default_factory=list)
    attachments: list[dict] = Field(default_factory=list)


# --- Hidden Work ---
class HiddenWorkOut(AttachmentsOutMixin):
    id: int
    project_id: int
    room_id: int | None
    stage: str
    wall_orientation: str
    title: str
    image_url: str
    notes: str
    tags: list
    created_at: datetime


class HiddenWorkQuery(BaseModel):
    question: str


class HiddenWorkUpdate(BaseModel):
    room_id: int | None = None
    stage: str | None = None
    wall_orientation: str | None = None
    title: str | None = None
    notes: str | None = None
    tags: list[str] | None = None
    attachments: list[dict] | None = None


# --- Budget & Payment & Quote ---
class BudgetItemCreate(BaseModel):
    category: str = "主材"
    item_name: str
    budget_amount: float = 0.0
    contract_amount: float = 0.0
    paid_amount: float = 0.0
    is_variation: bool = False
    notes: str = ""


class BudgetItemUpdate(BaseModel):
    category: str | None = None
    item_name: str | None = None
    budget_amount: float | None = None
    contract_amount: float | None = None
    paid_amount: float | None = None
    is_variation: bool | None = None
    notes: str | None = None


class BudgetItemOut(ORMModel):
    id: int
    project_id: int
    category: str
    item_name: str
    budget_amount: float
    contract_amount: float
    paid_amount: float
    is_variation: bool
    notes: str
    created_at: datetime


class PaymentMilestoneCreate(BaseModel):
    title: str
    amount: float = 0.0
    linked_task_id: int | None = None


class PaymentMilestoneUpdate(BaseModel):
    title: str | None = None
    amount: float | None = None
    linked_task_id: int | None = None
    status: str | None = None
    paid_at: date | None = None


class PaymentMilestoneOut(ORMModel):
    id: int
    project_id: int
    title: str
    amount: float
    linked_task_id: int | None
    status: str
    paid_at: date | None


class QuoteAuditOut(AttachmentsOutMixin):
    id: int
    project_id: int
    title: str
    source_image_url: str
    raw_text: str
    audit_summary: str
    risk_items: list
    created_at: datetime


# --- Knowledge, Notification, Share ---
class KnowledgeDocCreate(BaseModel):
    category: str = "施工规范"
    title: str
    content: str
    keywords: list[str] = Field(default_factory=list)


class KnowledgeDocUpdate(BaseModel):
    category: str | None = None
    title: str | None = None
    content: str | None = None
    keywords: list[str] | None = None


class KnowledgeDocOut(ORMModel):
    id: int
    project_id: int | None
    category: str
    title: str
    content: str
    keywords: list


class NotificationOut(ORMModel):
    id: int
    project_id: int
    notif_type: str
    severity: str
    title: str
    body: str
    target_url: str = ""
    is_read: bool
    sent_channels: list
    created_at: datetime

    @field_validator("target_url", mode="before")
    @classmethod
    def _coerce_target_url(cls, v):
        return v or ""


class ShareLinkCreate(BaseModel):
    title: str = "待整改问题清单"
    scope_type: str = "rectification_list"
    room_id: int | None = None
    task_id: int | None = None
    valid_days: int = 7
    allow_contractor_upload: bool = True
    passcode: str = ""


class ShareLinkOut(ORMModel):
    id: int
    project_id: int
    room_id: int | None = None
    task_id: int | None = None
    token: str
    title: str
    scope_type: str
    allow_contractor_upload: bool = True
    has_passcode: bool = False
    upload_count: int = 0
    expires_at: datetime
    created_at: datetime

    @field_validator("allow_contractor_upload", mode="before")
    @classmethod
    def _coerce_allow_upload(cls, v):
        return True if v is None else bool(v)

    @field_validator("upload_count", mode="before")
    @classmethod
    def _coerce_upload_count(cls, v):
        return int(v or 0)


# --- Design Documents & Material Pricing ---
class DesignDocumentUpdate(BaseModel):
    room_id: int | None = None
    doc_type: str | None = None
    title: str | None = None
    version: str | None = None
    specs: dict | None = None
    notes: str | None = None
    attachments: list[dict] | None = None


class DesignDocumentOut(AttachmentsOutMixin):
    id: int
    project_id: int
    room_id: int | None
    doc_type: str
    title: str
    version: str
    file_url: str
    file_name: str
    specs: dict
    notes: str
    created_at: datetime


class MaterialPriceCreate(BaseModel):
    room_id: int | None = None
    appliance_id: int | None = None
    category: str = "主材"
    compare_group: str = ""
    name: str
    brand_spec: str = ""
    unit: str = "项"
    quantity: float = 1.0
    unit_price: float = 0.0
    extra_fee: float = 0.0
    total_price: float | None = None
    paid_amount: float = 0.0
    status: str = "比价中"
    included_in_budget: bool = True
    supplier: str = ""
    notes: str = ""


class MaterialPriceUpdate(BaseModel):
    room_id: int | None = None
    appliance_id: int | None = None
    category: str | None = None
    compare_group: str | None = None
    name: str | None = None
    brand_spec: str | None = None
    unit: str | None = None
    quantity: float | None = None
    unit_price: float | None = None
    extra_fee: float | None = None
    total_price: float | None = None
    paid_amount: float | None = None
    status: str | None = None
    included_in_budget: bool | None = None
    supplier: str | None = None
    notes: str | None = None
    attachments: list[dict] | None = None


class MaterialPriceOut(AttachmentsOutMixin):
    id: int
    project_id: int
    room_id: int | None
    appliance_id: int | None
    smart_device_id: int | None = None
    smart_plan_id: int | None = None
    category: str
    compare_group: str
    name: str
    brand_spec: str
    unit: str
    quantity: float
    unit_price: float
    extra_fee: float
    total_price: float
    paid_amount: float
    status: str
    included_in_budget: bool
    supplier: str
    notes: str
    created_at: datetime


# --- Renovation Ideas (Inspiration & Clever Tricks) ---
class RenovationIdeaUpdate(BaseModel):
    room_id: int | None = None
    linked_task_id: int | None = None
    title: str | None = None
    category: str | None = None
    source: str | None = None
    content: str | None = None
    tags: list[str] | None = None
    image_urls: list[str] | None = None
    attachments: list[dict] | None = None
    status: str | None = None


class RenovationIdeaOut(AttachmentsOutMixin):
    id: int
    project_id: int
    room_id: int | None
    linked_task_id: int | None
    title: str
    category: str
    source: str
    content: str
    tags: list
    image_urls: list
    status: str
    created_at: datetime


# --- Smart Home Design & Devices ---
class SmartHomePlanUpdate(BaseModel):
    room_id: int | None = None
    linked_task_id: int | None = None
    title: str | None = None
    ecosystem: str | None = None
    wiring_mode: str | None = None
    version: str | None = None
    status: str | None = None
    design_fee: float | None = None
    install_fee: float | None = None
    paid_amount: float | None = None
    included_in_budget: bool | None = None
    scenes: list[dict] | None = None
    wiring_requirements: list[str] | None = None
    image_urls: list[str] | None = None
    attachments: list[dict] | None = None
    notes: str | None = None


class SmartHomePlanOut(AttachmentsOutMixin):
    id: int
    project_id: int
    room_id: int | None
    linked_task_id: int | None
    title: str
    ecosystem: str
    wiring_mode: str
    version: str
    status: str
    design_fee: float
    install_fee: float
    paid_amount: float
    included_in_budget: bool
    scenes: list
    wiring_requirements: list
    image_urls: list
    notes: str
    created_at: datetime
    synced_material_id: int | None = None


class SmartHomeDeviceUpdate(BaseModel):
    plan_id: int | None = None
    room_id: int | None = None
    linked_task_id: int | None = None
    category: str | None = None
    compare_group: str | None = None
    name: str | None = None
    brand: str | None = None
    model: str | None = None
    ecosystem: str | None = None
    protocol: str | None = None
    power_type: str | None = None
    unit: str | None = None
    quantity: float | None = None
    unit_price: float | None = None
    install_fee: float | None = None
    total_price: float | None = None
    paid_amount: float | None = None
    status: str | None = None
    included_in_budget: bool | None = None
    supplier: str | None = None
    image_urls: list[str] | None = None
    attachments: list[dict] | None = None
    specs: dict | None = None
    notes: str | None = None


class SmartHomeDeviceOut(AttachmentsOutMixin):
    id: int
    project_id: int
    plan_id: int | None
    room_id: int | None
    linked_task_id: int | None
    category: str
    compare_group: str
    name: str
    brand: str
    model: str
    ecosystem: str
    protocol: str
    power_type: str
    unit: str
    quantity: float
    unit_price: float
    install_fee: float
    total_price: float
    paid_amount: float
    status: str
    included_in_budget: bool
    supplier: str
    image_urls: list
    specs: dict
    notes: str
    created_at: datetime
    synced_material_id: int | None = None


class SmartHomePresetRequest(BaseModel):
    preset_key: str = "mijia_starter"


class AiModelSyncRequest(BaseModel):
    provider: str | None = None
    gemini_api_key: str | None = None
    gemini_model: str | None = None
    openai_base_url: str | None = None
    openai_api_key: str | None = None
    openai_model: str | None = None


class AiUsageLogOut(ORMModel):
    id: int
    project_id: int
    feature: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    created_at: datetime
