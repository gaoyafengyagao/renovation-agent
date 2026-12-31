from sqlalchemy.orm import Session

from ..models import ApplianceItem, MaterialPriceItem, SmartHomeDevice, SmartHomePlan


def compute_smart_device_total(
    quantity: float,
    unit_price: float,
    install_fee: float,
    explicit_total: float | None = None,
) -> float:
    """Calculate total price for a smart home device, preserving explicit overrides."""
    if explicit_total is not None and explicit_total > 0:
        return round(explicit_total, 2)
    return round(max(quantity, 0.0) * max(unit_price, 0.0) + max(install_fee, 0.0), 2)


def map_device_status_to_material_status(status: str) -> str:
    """Map SmartHomeDevice status into MaterialPriceItem budget accounting status."""
    mapping = {
        "比价中": "比价中",
        "已定未付": "已定未付",
        "已付定金": "已付定金",
        "已结清": "已结清",
        "已安装调试": "已结清",
        "已淘汰": "已淘汰",
    }
    return mapping.get((status or "").strip(), "比价中")


def map_plan_status_to_material_status(status: str, paid_amount: float, total: float) -> str:
    """Map SmartHomePlan status and payment progress into MaterialPriceItem status."""
    st = (status or "").strip()
    if st == "已淘汰":
        return "已淘汰"
    if st == "方案构思" and paid_amount <= 0:
        return "比价中"
    if st == "已调试上线" or (total > 0 and paid_amount >= total):
        return "已结清"
    if paid_amount > 0:
        return "已付定金"
    return "已定未付"


def sync_device_to_material(db: Session, device: SmartHomeDevice) -> MaterialPriceItem:
    """Keep a 1:1 MaterialPriceItem synchronized for a SmartHomeDevice."""
    mat = (
        db.query(MaterialPriceItem)
        .filter(MaterialPriceItem.smart_device_id == device.id)
        .first()
    )
    brand_spec = " ".join(part for part in [(device.brand or "").strip(), (device.model or "").strip()] if part)
    if device.ecosystem and device.ecosystem not in brand_spec:
        brand_spec = f"{brand_spec} ({device.ecosystem})".strip() if brand_spec else device.ecosystem

    mat_status = map_device_status_to_material_status(device.status)
    note_parts = [p for p in [device.power_type, device.protocol, (device.notes or "").strip()] if p]
    notes = " · ".join(note_parts)

    if mat:
        mat.project_id = device.project_id
        mat.room_id = device.room_id
        mat.category = "全屋智能"
        mat.compare_group = device.compare_group or ""
        mat.name = device.name
        mat.brand_spec = brand_spec
        mat.unit = device.unit or "个"
        mat.quantity = device.quantity
        mat.unit_price = device.unit_price
        mat.extra_fee = device.install_fee
        mat.total_price = device.total_price
        mat.paid_amount = device.paid_amount
        mat.status = mat_status
        mat.included_in_budget = device.included_in_budget
        mat.supplier = device.supplier or ""
        mat.notes = notes
        return mat

    mat = MaterialPriceItem(
        project_id=device.project_id,
        room_id=device.room_id,
        smart_device_id=device.id,
        category="全屋智能",
        compare_group=device.compare_group or "",
        name=device.name,
        brand_spec=brand_spec,
        unit=device.unit or "个",
        quantity=device.quantity,
        unit_price=device.unit_price,
        extra_fee=device.install_fee,
        total_price=device.total_price,
        paid_amount=device.paid_amount,
        status=mat_status,
        included_in_budget=device.included_in_budget,
        supplier=device.supplier or "",
        notes=notes,
    )
    db.add(mat)
    return mat


def sync_plan_to_material(db: Session, plan: SmartHomePlan) -> MaterialPriceItem | None:
    """Sync design/commissioning fees of a SmartHomePlan into MaterialPriceItem when non-zero."""
    design_fee = round(max(plan.design_fee or 0.0, 0.0), 2)
    install_fee = round(max(plan.install_fee or 0.0, 0.0), 2)
    paid = round(max(plan.paid_amount or 0.0, 0.0), 2)
    total = round(design_fee + install_fee, 2)

    mat = (
        db.query(MaterialPriceItem)
        .filter(MaterialPriceItem.smart_plan_id == plan.id)
        .first()
    )

    if total <= 0 and paid <= 0:
        if mat:
            db.delete(mat)
        return None

    brand_spec = " · ".join(p for p in [plan.ecosystem, plan.wiring_mode] if p)
    mat_status = map_plan_status_to_material_status(plan.status, paid, total)
    item_name = f"智能方案设计调试：{plan.title}"

    if mat:
        mat.project_id = plan.project_id
        mat.room_id = plan.room_id
        mat.category = "全屋智能"
        mat.name = item_name
        mat.brand_spec = brand_spec
        mat.unit = "套"
        mat.quantity = 1.0
        mat.unit_price = design_fee
        mat.extra_fee = install_fee
        mat.total_price = total
        mat.paid_amount = paid
        mat.status = mat_status
        mat.included_in_budget = plan.included_in_budget
        mat.notes = plan.notes or ""
        return mat

    mat = MaterialPriceItem(
        project_id=plan.project_id,
        room_id=plan.room_id,
        smart_plan_id=plan.id,
        category="全屋智能",
        compare_group="",
        name=item_name,
        brand_spec=brand_spec,
        unit="套",
        quantity=1.0,
        unit_price=design_fee,
        extra_fee=install_fee,
        total_price=total,
        paid_amount=paid,
        status=mat_status,
        included_in_budget=plan.included_in_budget,
        supplier="",
        notes=plan.notes or "",
    )
    db.add(mat)
    return mat


def sync_material_back_to_smart(db: Session, mat: MaterialPriceItem) -> None:
    """Propagate edits made in MaterialPriceItem back to its linked SmartHomeDevice or SmartHomePlan."""
    if mat.smart_device_id:
        device = db.query(SmartHomeDevice).filter(SmartHomeDevice.id == mat.smart_device_id).first()
        if device:
            device.room_id = mat.room_id
            device.compare_group = mat.compare_group or ""
            device.name = mat.name
            device.unit = mat.unit or "个"
            device.quantity = mat.quantity
            device.unit_price = mat.unit_price
            device.install_fee = mat.extra_fee
            device.total_price = mat.total_price
            device.paid_amount = mat.paid_amount
            device.included_in_budget = mat.included_in_budget
            device.supplier = mat.supplier or ""
            if mat.status == "已结清" and device.status == "已安装调试":
                pass
            else:
                device.status = mat.status
    elif mat.smart_plan_id:
        plan = db.query(SmartHomePlan).filter(SmartHomePlan.id == mat.smart_plan_id).first()
        if plan:
            plan.design_fee = mat.unit_price
            plan.install_fee = mat.extra_fee
            plan.paid_amount = mat.paid_amount
            plan.included_in_budget = mat.included_in_budget


def sync_material_back_to_appliance(db: Session, mat: MaterialPriceItem) -> None:
    """Propagate edits made in MaterialPriceItem back to its 1:1 linked ApplianceItem."""
    if not mat.appliance_id:
        return
    app = db.query(ApplianceItem).filter(ApplianceItem.id == mat.appliance_id).first()
    if not app:
        return
    app.room_id = mat.room_id
    app.name = mat.name
    if (mat.brand_spec or "").strip():
        app.brand_model = mat.brand_spec.strip()
    if mat.status == "已淘汰":
        mat.appliance_id = None
        return
    if mat.status == "比价中":
        if mat.total_price > 0:
            app.price_budget = mat.total_price
        if app.status not in ("shortlisted", "selected"):
            app.status = "shortlisted"
    elif mat.status == "已定未付":
        if mat.total_price > 0:
            app.price_actual = mat.total_price
        if app.status == "shortlisted":
            app.status = "selected"
    elif mat.status in ("已付定金", "已结清"):
        if mat.total_price > 0:
            app.price_actual = mat.total_price
        if app.status in ("shortlisted", "selected"):
            app.status = "ordered"
