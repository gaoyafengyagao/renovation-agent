from collections import defaultdict
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import MaterialPriceItem, SmartHomeDevice, SmartHomePlan
from ..schemas import MaterialPriceCreate, MaterialPriceOut, MaterialPriceUpdate
from ..services.auth import require_owner
from ..services.finance_rollup import normalize_category, summarize_materials
from ..services.smart_home_sync import sync_material_back_to_appliance, sync_material_back_to_smart

router = APIRouter(prefix="/api", tags=["materials"])


def _compute_total(qty: float, unit_price: float, extra_fee: float, explicit_total: float | None) -> float:
    if explicit_total is not None and explicit_total > 0:
        return round(explicit_total, 2)
    return round(max(qty, 0.0) * max(unit_price, 0.0) + max(extra_fee, 0.0), 2)


@router.get("/projects/{project_id}/materials", response_model=dict)
def list_materials(project_id: int, category: str = "", db: Session = Depends(get_db)):
    q = db.query(MaterialPriceItem).filter(MaterialPriceItem.project_id == project_id)
    all_items = q.order_by(MaterialPriceItem.created_at.desc(), MaterialPriceItem.id.desc()).all()
    summary = summarize_materials(all_items)
    filtered = [it for it in all_items if not category.strip() or it.category == category.strip()]
    return {
        "summary": summary,
        "items": [MaterialPriceOut.model_validate(it) for it in filtered],
    }


@router.post("/projects/{project_id}/materials", response_model=MaterialPriceOut)
def create_material(project_id: int, payload: MaterialPriceCreate, db: Session = Depends(get_db)):
    data = payload.model_dump()
    explicit_total = data.pop("total_price", None)
    total = _compute_total(data["quantity"], data["unit_price"], data["extra_fee"], explicit_total)
    item = MaterialPriceItem(project_id=project_id, total_price=total, **data)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.patch("/materials/{item_id}", response_model=MaterialPriceOut)
def update_material(item_id: int, payload: MaterialPriceUpdate, db: Session = Depends(get_db)):
    item = db.query(MaterialPriceItem).filter(MaterialPriceItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Material item not found")
    updates = payload.model_dump(exclude_unset=True)
    explicit_total = updates.get("total_price")
    for k, v in updates.items():
        setattr(item, k, v)
    if "total_price" not in updates or updates["total_price"] is None:
        item.total_price = _compute_total(item.quantity, item.unit_price, item.extra_fee, None)
    elif explicit_total == 0 and (item.quantity * item.unit_price + item.extra_fee) > 0:
        item.total_price = _compute_total(item.quantity, item.unit_price, item.extra_fee, None)
    sync_material_back_to_smart(db, item)
    sync_material_back_to_appliance(db, item)
    db.commit()
    db.refresh(item)
    return item


@router.post("/materials/{item_id}/select", response_model=dict)
def select_winning_quote(item_id: int, db: Session = Depends(get_db)):
    """Lock one quote in a compare_group and automatically mark competing 比价中 quotes as 已淘汰."""
    item = db.query(MaterialPriceItem).filter(MaterialPriceItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Material item not found")

    if item.status in ("比价中", "已淘汰"):
        item.status = "已定未付"
    sync_material_back_to_smart(db, item)
    sync_material_back_to_appliance(db, item)

    eliminated_ids: list[int] = []
    group = (item.compare_group or "").strip()
    if group:
        target_cat = normalize_category(item.category)
        siblings = (
            db.query(MaterialPriceItem)
            .filter(
                MaterialPriceItem.project_id == item.project_id,
                MaterialPriceItem.id != item.id,
                MaterialPriceItem.compare_group == group,
                MaterialPriceItem.status == "比价中",
            )
            .all()
        )
        for sib in siblings:
            if normalize_category(sib.category) == target_cat:
                sib.status = "已淘汰"
                sync_material_back_to_smart(db, sib)
                sync_material_back_to_appliance(db, sib)
                eliminated_ids.append(sib.id)

    db.commit()
    db.refresh(item)
    return {"selected": MaterialPriceOut.model_validate(item), "eliminated_ids": eliminated_ids}


@router.delete("/materials/{item_id}")
def delete_material(
    item_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    item = db.query(MaterialPriceItem).filter(MaterialPriceItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Material item not found")
    if item.smart_device_id:
        dev = db.query(SmartHomeDevice).filter(SmartHomeDevice.id == item.smart_device_id).first()
        if dev:
            dev.included_in_budget = False
    if item.smart_plan_id:
        plan = db.query(SmartHomePlan).filter(SmartHomePlan.id == item.smart_plan_id).first()
        if plan:
            plan.included_in_budget = False
    db.delete(item)
    db.commit()
    return {"ok": True}
