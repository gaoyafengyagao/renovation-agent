from collections import defaultdict
import json
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    BudgetItem,
    MaterialPriceItem,
    Project,
    Room,
    SmartHomeDevice,
    SmartHomePlan,
    Task,
)
from ..schemas import (
    SmartHomeDeviceOut,
    SmartHomeDeviceUpdate,
    SmartHomePlanOut,
    SmartHomePlanUpdate,
    SmartHomePresetRequest,
)
from ..services.auth import require_owner
from ..services.finance_rollup import normalize_category, summarize_materials
from ..services.smart_home_sync import (
    compute_smart_device_total,
    sync_device_to_material,
    sync_plan_to_material,
)
from ..services.storage import save_upload_file

router = APIRouter(prefix="/api", tags=["smart_home"])


def _parse_json_list(raw: str, default: list | None = None) -> list:
    if not raw or not raw.strip():
        return list(default or [])
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else list(default or [])
    except json.JSONDecodeError:
        return list(default or [])


def _parse_json_dict(raw: str) -> dict:
    if not raw or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def _serialize_plans(db: Session, plans: list[SmartHomePlan]) -> list[SmartHomePlanOut]:
    if not plans:
        return []
    plan_ids = [p.id for p in plans]
    mats = (
        db.query(MaterialPriceItem)
        .filter(MaterialPriceItem.smart_plan_id.in_(plan_ids))
        .all()
    )
    mat_by_plan = {m.smart_plan_id: m.id for m in mats}
    out: list[SmartHomePlanOut] = []
    for p in plans:
        dto = SmartHomePlanOut.model_validate(p)
        dto.synced_material_id = mat_by_plan.get(p.id)
        out.append(dto)
    return out


def _serialize_devices(db: Session, devices: list[SmartHomeDevice]) -> list[SmartHomeDeviceOut]:
    if not devices:
        return []
    dev_ids = [d.id for d in devices]
    mats = (
        db.query(MaterialPriceItem)
        .filter(MaterialPriceItem.smart_device_id.in_(dev_ids))
        .all()
    )
    mat_by_dev = {m.smart_device_id: m.id for m in mats}
    out: list[SmartHomeDeviceOut] = []
    for d in devices:
        dto = SmartHomeDeviceOut.model_validate(d)
        dto.synced_material_id = mat_by_dev.get(d.id)
        out.append(dto)
    return out


def _compute_smart_overview(
    db: Session,
    project_id: int,
    plans: list[SmartHomePlan],
    devices: list[SmartHomeDevice],
) -> tuple[dict, dict]:
    smart_mats = (
        db.query(MaterialPriceItem)
        .filter(
            MaterialPriceItem.project_id == project_id,
            (MaterialPriceItem.smart_device_id.isnot(None))
            | (MaterialPriceItem.smart_plan_id.isnot(None)),
        )
        .all()
    )
    mat_summary = summarize_materials(smart_mats)

    rooms = db.query(Room).filter(Room.project_id == project_id).all()
    room_map = {r.id: r.name for r in rooms}

    budget_items = db.query(BudgetItem).filter(BudgetItem.project_id == project_id).all()
    budget_planned = round(
        sum(
            b.budget_amount or 0.0
            for b in budget_items
            if normalize_category(b.category) == "全屋智能"
        ),
        2,
    )

    active_devices = [d for d in devices if d.status != "已淘汰"]
    included_devices = [d for d in active_devices if d.included_in_budget]

    # Deduplicate compare groups for brand / category / room / ecosystem breakdowns
    confirmed_groups = {
        (d.compare_group or "").strip()
        for d in included_devices
        if d.status != "比价中" and (d.compare_group or "").strip()
    }
    by_brand: dict[str, float] = defaultdict(float)
    by_category: dict[str, float] = defaultdict(float)
    by_room: dict[str, float] = defaultdict(float)
    by_ecosystem_count: dict[str, int] = defaultdict(int)

    comparing_groups: dict[str, list[SmartHomeDevice]] = defaultdict(list)

    for d in included_devices:
        grp = (d.compare_group or "").strip()
        brand_key = (d.brand or "").strip() or "未填品牌"
        room_key = room_map.get(d.room_id, "全屋通用") if d.room_id else "全屋通用"
        if d.status != "比价中":
            by_brand[brand_key] += d.total_price
            by_category[d.category] += d.total_price
            by_room[room_key] += d.total_price
        elif grp:
            if grp not in confirmed_groups:
                comparing_groups[grp].append(d)
        else:
            by_brand[brand_key] += d.total_price
            by_category[d.category] += d.total_price
            by_room[room_key] += d.total_price

    for grp, candidates in comparing_groups.items():
        avg_val = round(sum(c.total_price for c in candidates) / len(candidates), 2)
        first = candidates[0]
        brands = {((c.brand or "").strip() or "未填品牌") for c in candidates}
        b_label = next(iter(brands)) if len(brands) == 1 else "多品牌比价中"
        r_label = room_map.get(first.room_id, "全屋通用") if first.room_id else "全屋通用"
        by_brand[b_label] += avg_val
        by_category[first.category] += avg_val
        by_room[r_label] += avg_val

    for d in active_devices:
        eco = (d.ecosystem or "").strip() or "其他"
        by_ecosystem_count[eco] += 1

    plans_fee_total = round(
        sum(
            max(p.design_fee or 0.0, 0.0) + max(p.install_fee or 0.0, 0.0)
            for p in plans
            if p.status != "已淘汰" and p.included_in_budget
        ),
        2,
    )

    confirmed_amount = mat_summary["confirmed_amount"]
    total_paid = mat_summary["total_paid"]
    summary = {
        "plans_count": len(plans),
        "devices_count": len(devices),
        "active_devices_count": len(active_devices),
        "total_device_quantity": round(sum(d.quantity or 0.0 for d in active_devices), 2),
        "plans_fee_total": plans_fee_total,
        "total_amount": mat_summary["total_amount"],
        "confirmed_amount": confirmed_amount,
        "comparing_amount": mat_summary["comparing_amount"],
        "total_paid": total_paid,
        "pending_payment": round(max(0.0, confirmed_amount - total_paid), 2),
        "budget_planned": budget_planned,
        "active_compare_groups": mat_summary["active_compare_groups"],
        "excluded_count": mat_summary["excluded_count"],
        "eliminated_count": mat_summary["eliminated_count"],
        "by_brand": {k: round(v, 2) for k, v in sorted(by_brand.items(), key=lambda kv: -kv[1]) if v > 0},
        "by_category": {k: round(v, 2) for k, v in sorted(by_category.items(), key=lambda kv: -kv[1]) if v > 0},
        "by_room": {k: round(v, 2) for k, v in sorted(by_room.items(), key=lambda kv: -kv[1]) if v > 0},
        "by_ecosystem_count": dict(by_ecosystem_count),
    }

    # Pre-wiring & ecosystem readiness radar
    neutral_by_room: dict[str, dict] = {}
    outlet_devices: list[dict] = []
    poe_devices: list[dict] = []
    driver_devices: list[dict] = []
    gateway_ecosystems: set[str] = set()
    subdevice_ecosystems: dict[str, list[str]] = defaultdict(list)

    for d in active_devices:
        r_name = room_map.get(d.room_id, "全屋通用") if d.room_id else "全屋通用"
        entry = {
            "id": d.id,
            "name": d.name,
            "brand": d.brand,
            "room_name": r_name,
            "quantity": d.quantity,
            "unit": d.unit,
        }
        ptype = d.power_type or ""
        if "零火" in ptype:
            bucket = neutral_by_room.setdefault(
                r_name, {"room_name": r_name, "count": 0, "devices": []}
            )
            qty_val = float(d.quantity or 0)
            bucket["count"] += qty_val or 1
            qty_str = str(int(qty_val)) if qty_val.is_integer() else str(qty_val)
            bucket["devices"].append(f"{d.name}×{qty_str}")
        elif "220V" in ptype or "电源" in ptype or "插座" in ptype:
            outlet_devices.append(entry)
        elif "PoE" in ptype or "网线" in ptype:
            poe_devices.append(entry)
        elif "直流" in ptype or "检修" in ptype or "变压器" in ptype:
            driver_devices.append(entry)

        eco = (d.ecosystem or "").strip() or "其他"
        if d.category == "网关与网络" or "网关" in d.name or "中枢" in d.name:
            gateway_ecosystems.add(eco)
        elif any(k in (d.protocol or "") for k in ("Zigbee", "Mesh", "Thread")):
            subdevice_ecosystems[eco].append(d.name)

    missing_gateway_ecosystems = [
        {"ecosystem": eco, "subdevice_count": len(names), "sample_devices": names[:3]}
        for eco, names in subdevice_ecosystems.items()
        if eco not in gateway_ecosystems
    ]

    wiring_radar = {
        "neutral_wire_total": round(sum(v["count"] for v in neutral_by_room.values()), 2),
        "neutral_wire_rooms": list(neutral_by_room.values()),
        "outlet_220v_devices": outlet_devices,
        "poe_devices": poe_devices,
        "driver_devices": driver_devices,
        "missing_gateway_ecosystems": missing_gateway_ecosystems,
    }

    return summary, wiring_radar


@router.get("/projects/{project_id}/smart-home", response_model=dict)
def get_smart_home_overview(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    plans = (
        db.query(SmartHomePlan)
        .filter(SmartHomePlan.project_id == project_id)
        .order_by(SmartHomePlan.created_at.desc(), SmartHomePlan.id.desc())
        .all()
    )
    devices = (
        db.query(SmartHomeDevice)
        .filter(SmartHomeDevice.project_id == project_id)
        .order_by(SmartHomeDevice.created_at.desc(), SmartHomeDevice.id.desc())
        .all()
    )
    summary, wiring_radar = _compute_smart_overview(db, project_id, plans, devices)
    return {
        "plans": _serialize_plans(db, plans),
        "devices": _serialize_devices(db, devices),
        "summary": summary,
        "wiring_radar": wiring_radar,
    }


# --- Smart Home Plans (Design) ---
@router.post("/projects/{project_id}/smart-home/plans", response_model=SmartHomePlanOut)
async def create_smart_home_plan(
    project_id: int,
    title: str = Form(...),
    ecosystem: str = Form(default="米家 / 小米"),
    wiring_mode: str = Form(default="全屋零火线 + Zigbee/Mesh"),
    version: str = Form(default="v1"),
    status: str = Form(default="方案构思"),
    room_id: int | None = Form(default=None),
    linked_task_id: int | None = Form(default=None),
    design_fee: float = Form(default=0.0),
    install_fee: float = Form(default=0.0),
    paid_amount: float = Form(default=0.0),
    included_in_budget: bool = Form(default=True),
    scenes_json: str = Form(default="[]"),
    wiring_requirements_json: str = Form(default="[]"),
    notes: str = Form(default=""),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    saved_urls: list[str] = []
    for f in files:
        if f and f.filename:
            saved_urls.append(await save_upload_file(f, "smart_home"))

    plan = SmartHomePlan(
        project_id=project_id,
        room_id=room_id,
        linked_task_id=linked_task_id,
        title=title.strip(),
        ecosystem=ecosystem.strip() or "米家 / 小米",
        wiring_mode=wiring_mode.strip() or "全屋零火线 + Zigbee/Mesh",
        version=version.strip() or "v1",
        status=status.strip() or "方案构思",
        design_fee=round(max(design_fee, 0.0), 2),
        install_fee=round(max(install_fee, 0.0), 2),
        paid_amount=round(max(paid_amount, 0.0), 2),
        included_in_budget=included_in_budget,
        scenes=_parse_json_list(scenes_json),
        wiring_requirements=_parse_json_list(wiring_requirements_json),
        image_urls=saved_urls,
        notes=notes.strip(),
    )
    db.add(plan)
    db.flush()
    sync_plan_to_material(db, plan)
    db.commit()
    db.refresh(plan)
    return _serialize_plans(db, [plan])[0]


@router.patch("/smart-home/plans/{plan_id}", response_model=SmartHomePlanOut)
def update_smart_home_plan(
    plan_id: int,
    payload: SmartHomePlanUpdate,
    db: Session = Depends(get_db),
):
    plan = db.query(SmartHomePlan).filter(SmartHomePlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Smart home plan not found")

    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(plan, k, v)
    sync_plan_to_material(db, plan)
    db.commit()
    db.refresh(plan)
    return _serialize_plans(db, [plan])[0]


@router.post("/smart-home/plans/{plan_id}/images", response_model=SmartHomePlanOut)
async def add_smart_home_plan_images(
    plan_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    plan = db.query(SmartHomePlan).filter(SmartHomePlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Smart home plan not found")
    urls = list(plan.image_urls or [])
    for f in files:
        if f and f.filename:
            urls.append(await save_upload_file(f, "smart_home"))
    plan.image_urls = urls
    db.commit()
    db.refresh(plan)
    return _serialize_plans(db, [plan])[0]


@router.post("/smart-home/plans/{plan_id}/apply-to-task", response_model=dict)
def apply_smart_plan_to_task(plan_id: int, db: Session = Depends(get_db)):
    plan = db.query(SmartHomePlan).filter(SmartHomePlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Smart home plan not found")
    if not plan.linked_task_id:
        raise HTTPException(status_code=400, detail="请先为该智能方案绑定一个施工交底工序（如现场水电定位交底）")
    task = db.query(Task).filter(Task.id == plan.linked_task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="关联的施工工序不存在")

    reqs = "；".join(str(r) for r in (plan.wiring_requirements or []) if str(r).strip())
    detail = " | ".join(p for p in [f"{plan.ecosystem} / {plan.wiring_mode}", reqs, plan.notes] if p)
    entry = f"【全屋智能设计】{plan.title}：{detail}"
    existing = (task.construction_notes or "").strip()
    if entry not in existing:
        task.construction_notes = f"{existing}\n{entry}".strip() if existing else entry

    if plan.status in ("方案构思", "水电交底中"):
        plan.status = "点位已确认"
        sync_plan_to_material(db, plan)

    db.commit()
    db.refresh(plan)
    return {"plan": _serialize_plans(db, [plan])[0], "task_title": task.title}


@router.delete("/smart-home/plans/{plan_id}")
def delete_smart_home_plan(
    plan_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    plan = db.query(SmartHomePlan).filter(SmartHomePlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Smart home plan not found")

    db.query(MaterialPriceItem).filter(MaterialPriceItem.smart_plan_id == plan.id).delete()
    db.query(SmartHomeDevice).filter(SmartHomeDevice.plan_id == plan.id).update({"plan_id": None})
    db.delete(plan)
    db.commit()
    return {"ok": True}


# --- Smart Home Devices ---
@router.post("/projects/{project_id}/smart-home/devices", response_model=SmartHomeDeviceOut)
async def create_smart_home_device(
    project_id: int,
    name: str = Form(...),
    brand: str = Form(default=""),
    model: str = Form(default=""),
    category: str = Form(default="智能开关与面板"),
    compare_group: str = Form(default=""),
    plan_id: int | None = Form(default=None),
    room_id: int | None = Form(default=None),
    linked_task_id: int | None = Form(default=None),
    ecosystem: str = Form(default="米家 / 小米"),
    protocol: str = Form(default="Zigbee 3.0"),
    power_type: str = Form(default="需零火线(86底盒)"),
    unit: str = Form(default="个"),
    quantity: float = Form(default=1.0),
    unit_price: float = Form(default=0.0),
    install_fee: float = Form(default=0.0),
    total_price: float | None = Form(default=None),
    paid_amount: float = Form(default=0.0),
    status: str = Form(default="已定未付"),
    included_in_budget: bool = Form(default=True),
    supplier: str = Form(default=""),
    specs_json: str = Form(default="{}"),
    notes: str = Form(default=""),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    saved_urls: list[str] = []
    for f in files:
        if f and f.filename:
            saved_urls.append(await save_upload_file(f, "smart_home"))

    computed_total = compute_smart_device_total(quantity, unit_price, install_fee, total_price)
    device = SmartHomeDevice(
        project_id=project_id,
        plan_id=plan_id,
        room_id=room_id,
        linked_task_id=linked_task_id,
        category=category.strip() or "智能开关与面板",
        compare_group=compare_group.strip(),
        name=name.strip(),
        brand=brand.strip(),
        model=model.strip(),
        ecosystem=ecosystem.strip() or "米家 / 小米",
        protocol=protocol.strip() or "Zigbee 3.0",
        power_type=power_type.strip() or "需零火线(86底盒)",
        unit=unit.strip() or "个",
        quantity=max(quantity, 0.0),
        unit_price=round(max(unit_price, 0.0), 2),
        install_fee=round(max(install_fee, 0.0), 2),
        total_price=computed_total,
        paid_amount=round(max(paid_amount, 0.0), 2),
        status=status.strip() or "已定未付",
        included_in_budget=included_in_budget,
        supplier=supplier.strip(),
        image_urls=saved_urls,
        specs=_parse_json_dict(specs_json),
        notes=notes.strip(),
    )
    db.add(device)
    db.flush()
    sync_device_to_material(db, device)
    db.commit()
    db.refresh(device)
    return _serialize_devices(db, [device])[0]


@router.patch("/smart-home/devices/{device_id}", response_model=SmartHomeDeviceOut)
def update_smart_home_device(
    device_id: int,
    payload: SmartHomeDeviceUpdate,
    db: Session = Depends(get_db),
):
    device = db.query(SmartHomeDevice).filter(SmartHomeDevice.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Smart home device not found")

    updates = payload.model_dump(exclude_unset=True)
    explicit_total = updates.get("total_price")
    for k, v in updates.items():
        setattr(device, k, v)

    if "total_price" not in updates or updates["total_price"] is None:
        device.total_price = compute_smart_device_total(device.quantity, device.unit_price, device.install_fee, None)
    elif explicit_total == 0 and (device.quantity * device.unit_price + device.install_fee) > 0:
        device.total_price = compute_smart_device_total(device.quantity, device.unit_price, device.install_fee, None)

    sync_device_to_material(db, device)
    db.commit()
    db.refresh(device)
    return _serialize_devices(db, [device])[0]


@router.post("/smart-home/devices/{device_id}/images", response_model=SmartHomeDeviceOut)
async def add_smart_home_device_images(
    device_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    device = db.query(SmartHomeDevice).filter(SmartHomeDevice.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Smart home device not found")
    urls = list(device.image_urls or [])
    for f in files:
        if f and f.filename:
            urls.append(await save_upload_file(f, "smart_home"))
    device.image_urls = urls
    db.commit()
    db.refresh(device)
    return _serialize_devices(db, [device])[0]


@router.post("/smart-home/devices/{device_id}/select", response_model=dict)
def select_winning_smart_device(device_id: int, db: Session = Depends(get_db)):
    """Lock one smart device quote in a compare_group and mark competing 比价中 quotes as 已淘汰."""
    device = db.query(SmartHomeDevice).filter(SmartHomeDevice.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Smart home device not found")

    if device.status in ("比价中", "已淘汰"):
        device.status = "已定未付"
    sync_device_to_material(db, device)

    eliminated_ids: list[int] = []
    group = (device.compare_group or "").strip()
    if group:
        siblings = (
            db.query(SmartHomeDevice)
            .filter(
                SmartHomeDevice.project_id == device.project_id,
                SmartHomeDevice.id != device.id,
                SmartHomeDevice.compare_group == group,
                SmartHomeDevice.status == "比价中",
            )
            .all()
        )
        for sib in siblings:
            sib.status = "已淘汰"
            sync_device_to_material(db, sib)
            eliminated_ids.append(sib.id)

    db.commit()
    db.refresh(device)
    return {
        "selected": _serialize_devices(db, [device])[0],
        "eliminated_ids": eliminated_ids,
    }


@router.delete("/smart-home/devices/{device_id}")
def delete_smart_home_device(
    device_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    device = db.query(SmartHomeDevice).filter(SmartHomeDevice.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Smart home device not found")
    db.query(MaterialPriceItem).filter(MaterialPriceItem.smart_device_id == device.id).delete()
    db.delete(device)
    db.commit()
    return {"ok": True}


# --- Starter Presets ---
PRESET_TEMPLATES = {
    "mijia_starter": {
        "plan": {
            "title": "全屋米家高性价比零火线智能方案",
            "ecosystem": "米家 / 小米",
            "wiring_mode": "全屋零火线 + Bluetooth Mesh / Wi-Fi",
            "version": "v1",
            "status": "水电交底中",
            "design_fee": 0.0,
            "install_fee": 600.0,
            "scenes": [
                {"name": "回家模式", "trigger": "智能门锁指纹开锁", "action": "玄关与客厅灯渐亮、窗帘拉开、关闭安防布防"},
                {"name": "离家模式", "trigger": "玄关无线开关双击", "action": "关闭全屋灯光与空调、扫地机开始清扫"},
                {"name": "起夜模式", "trigger": "主卫/过道人在传感器感应(夜间)", "action": "开启20%暖色地脚灯/灯带，无人3分钟关闭"},
            ],
            "wiring_requirements": [
                "全屋所有开关底盒统一预留零火线（建议使用 50mm 以上深底盒）",
                "客厅/主卧电动窗帘盒内侧预留 220V 五孔插座（双轨盒宽≥20cm）",
                "弱电箱预留强电插座与主路由/中枢网关网口，全屋房间拉超六类网线",
                "厨卫水槽/洗衣机下方预留防溢水监测点位，天花人在传感器预留零火线",
            ],
            "notes": "适合半包装修水电前交底，开关与传感器性价比高、支持本地中枢断网可执行。",
        },
        "devices": [
            ("网关与网络", "小米中枢网关", "小米", "Xiaomi 中枢网关", "米家 / 小米", "Bluetooth Mesh / 有线网口", "需220V电源/插座", "台", 1, 299, 0, "客厅餐厅", "比价中", ""),
            ("门锁与安防监控", "全自动人脸识别智能门锁", "小米", "智能门锁 2 Pro", "米家 / 小米", "Bluetooth Mesh / Wi-Fi", "电池供电(免布线)", "把", 1, 1899, 0, "客厅餐厅", "比价中", "入户门锁"),
            ("智能开关与面板", "全屋零火智能墙壁开关（单/双/三键）", "小米", "Xiaomi 智能开关 零火版", "米家 / 小米", "Bluetooth Mesh", "需零火线(86底盒)", "个", 12, 79, 0, "", "比价中", ""),
            ("窗帘与遮阳", "客厅+主卧静音电动窗帘套装", "小米", "米家智能窗帘 1S（含3米轨道测量）", "米家 / 小米", "Wi-Fi / Mesh", "需220V电源/插座", "套", 2, 799, 200, "客厅餐厅", "比价中", ""),
            ("传感器与自动化", "卫生间/玄关吸顶人在传感器", "领普", "ES3 毫米波人在传感器(零火吸顶)", "米家 / 小米", "Bluetooth Mesh", "需零火线(86底盒)", "个", 3, 129, 0, "主卫", "比价中", ""),
            ("门锁与安防监控", "厨卫阳台水浸传感器", "小米", "小米水浸卫士", "米家 / 小米", "Bluetooth Mesh", "电池供电(免布线)", "个", 3, 59, 0, "厨房", "比价中", ""),
        ],
    },
    "aqara_pro": {
        "plan": {
            "title": "Aqara 全屋无主灯调光与 HomeKit / Matter 旗舰方案",
            "ecosystem": "Aqara / 绿米",
            "wiring_mode": "全屋零火线 + Zigbee 3.0 + PoE/Matter",
            "version": "v1",
            "status": "水电交底中",
            "design_fee": 1200.0,
            "install_fee": 1500.0,
            "scenes": [
                {"name": "观影模式", "trigger": "客厅S1E妙控屏一键触发", "action": "关闭主氛围光、调暗灯带至15%、闭合客厅遮光帘"},
                {"name": "晨起唤醒", "trigger": "工作日 07:30", "action": "主卧纱帘缓缓开启、筒射灯2700K-4000K渐亮"},
                {"name": "归家联动", "trigger": "门锁回家验证", "action": "联动玄关射灯、新风换气开启"},
            ],
            "wiring_requirements": [
                "全屋开关底盒预留零火线，S1E/集悦妙控屏位置底盒深度≥60mm",
                "无主灯吊顶预留 24V/48V 调光驱动电源放置位及 30×30cm 检修口",
                "客厅/阳台/主卧窗帘盒留 220V 供电，M3 网关位置留 PoE 网线",
                "中央空调预留 VRF 控制器 485 网关电源线与信号线",
            ],
            "notes": "支持 Apple HomeKit 与 Matter 跨生态联动，含专业上门点位勘测与调试服务。",
        },
        "devices": [
            ("网关与网络", "方舟智慧中枢网关", "Aqara", "Hub M3 (PoE/Matter)", "Aqara / 绿米", "Zigbee 3.0 / Thread / Matter", "PoE网线供电", "台", 1, 1099, 0, "客厅餐厅", "比价中", ""),
            ("智能开关与面板", "玄关/客厅智能妙控屏", "Aqara", "MagicPad S1E 妙控开关", "Aqara / 绿米", "Zigbee 3.0 / Wi-Fi", "需零火线(86底盒)", "个", 2, 499, 0, "客厅餐厅", "比价中", ""),
            ("智能开关与面板", "全屋零火智能墙壁开关 D1/Z1", "Aqara", "Z1 Pro 零火开关", "Aqara / 绿米", "Zigbee 3.0", "需零火线(86底盒)", "个", 10, 219, 0, "", "比价中", ""),
            ("智能照明与驱动", "客厅无主灯 Zigbee 调光驱动电源", "Aqara", "H1 恒流调光驱动", "Aqara / 绿米", "Zigbee 3.0", "直流驱动预留检修口", "个", 4, 249, 0, "客厅餐厅", "比价中", ""),
            ("窗帘与遮阳", "C3 静音电动窗帘电机（含定制轨道）", "Aqara", "C3 Zigbee 电机", "Aqara / 绿米", "Zigbee 3.0", "需220V电源/插座", "套", 2, 1180, 300, "主卧", "比价中", ""),
            ("传感器与自动化", "FP2 多目标毫米波人在传感器", "Aqara", "FP2 空间存在传感器", "Aqara / 绿米", "Wi-Fi / HomeKit", "需220V电源/插座", "个", 2, 499, 0, "客厅餐厅", "比价中", ""),
        ],
    },
}


@router.post("/projects/{project_id}/smart-home/presets", response_model=dict)
def apply_smart_home_preset(
    project_id: int,
    payload: SmartHomePresetRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    tpl = PRESET_TEMPLATES.get(payload.preset_key)
    if not tpl:
        raise HTTPException(status_code=400, detail="未知的智能家居模板")

    rooms = db.query(Room).filter(Room.project_id == project_id).all()
    room_by_name = {r.name: r.id for r in rooms}
    mep_task = (
        db.query(Task)
        .filter(Task.project_id == project_id, Task.code == "mep_briefing")
        .first()
    )
    install_task = (
        db.query(Task)
        .filter(Task.project_id == project_id, Task.code == "lights_sanitary_install")
        .first()
    )

    p_spec = tpl["plan"]
    plan = SmartHomePlan(
        project_id=project_id,
        room_id=None,
        linked_task_id=mep_task.id if mep_task else None,
        title=p_spec["title"],
        ecosystem=p_spec["ecosystem"],
        wiring_mode=p_spec["wiring_mode"],
        version=p_spec["version"],
        status=p_spec["status"],
        design_fee=p_spec["design_fee"],
        install_fee=p_spec["install_fee"],
        paid_amount=0.0,
        included_in_budget=True,
        scenes=p_spec["scenes"],
        wiring_requirements=p_spec["wiring_requirements"],
        image_urls=[],
        notes=p_spec["notes"],
    )
    db.add(plan)
    db.flush()
    sync_plan_to_material(db, plan)

    created_devices: list[SmartHomeDevice] = []
    for cat, dname, brand, model, eco, proto, ptype, unit, qty, uprice, ifee, rname, st, cmp_grp in tpl["devices"]:
        total = compute_smart_device_total(qty, uprice, ifee, None)
        dev = SmartHomeDevice(
            project_id=project_id,
            plan_id=plan.id,
            room_id=room_by_name.get(rname) if rname else None,
            linked_task_id=install_task.id if install_task else (mep_task.id if mep_task else None),
            category=cat,
            compare_group=cmp_grp,
            name=dname,
            brand=brand,
            model=model,
            ecosystem=eco,
            protocol=proto,
            power_type=ptype,
            unit=unit,
            quantity=float(qty),
            unit_price=float(uprice),
            install_fee=float(ifee),
            total_price=total,
            paid_amount=0.0,
            status=st,
            included_in_budget=True,
            supplier="",
            image_urls=[],
            specs={},
            notes="",
        )
        db.add(dev)
        db.flush()
        sync_device_to_material(db, dev)
        created_devices.append(dev)

    db.commit()
    return {
        "plan": _serialize_plans(db, [plan])[0],
        "created_devices_count": len(created_devices),
    }
