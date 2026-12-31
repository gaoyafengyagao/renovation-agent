from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import ApplianceItem, MaterialPriceItem, Project, Room
from ..schemas import ApplianceCreate, ApplianceOut, ApplianceUpdate, MaterialPriceOut
from ..services.auth import require_owner
from ..services.dag_engine import evaluate_alerts_and_milestones, recalculate_schedule
from ..services.dimension_checker import check_appliance_dimensions

router = APIRouter(prefix="/api", tags=["appliances"])


def _run_dim_check(db: Session, item: ApplianceItem) -> None:
    room = db.query(Room).filter(Room.id == item.room_id).first() if item.room_id else None
    project = db.query(Project).filter(Project.id == item.project_id).first()
    item.dimension_check_result = check_appliance_dimensions(
        item.name,
        item.dimensions or {},
        room.name if room else "未指定房间",
        room.dimensions if room else {},
        project.elevator_dimensions if project else {},
    )


def _map_appliance_to_material_fields(item: ApplianceItem) -> tuple[str, str, float]:
    cat_map = {
        "厨电": "电器",
        "大家电": "电器",
        "卫浴": "主材",
        "主材": "主材",
        "定制": "定制",
        "门窗": "门窗",
    }
    target_cat = cat_map.get(item.category, "电器")
    status_map = {
        "shortlisted": "比价中",
        "selected": "已定未付",
        "ordered": "已付定金",
        "in_transit": "已付定金",
        "delivered": "已结清",
        "installed": "已结清",
        "accepted": "已结清",
    }
    mat_status = status_map.get(item.status, "比价中")
    price = item.price_actual if item.price_actual > 0 else item.price_budget
    return target_cat, mat_status, price


def _sync_linked_material(db: Session, item: ApplianceItem, create_if_missing: bool = False) -> tuple[MaterialPriceItem | None, bool]:
    """Maintain 1-to-1 sync between an ApplianceItem and its MaterialPriceItem via appliance_id."""
    mat = (
        db.query(MaterialPriceItem)
        .filter(MaterialPriceItem.appliance_id == item.id)
        .first()
    )
    if not mat and create_if_missing:
        mat = (
            db.query(MaterialPriceItem)
            .filter(
                MaterialPriceItem.project_id == item.project_id,
                MaterialPriceItem.appliance_id.is_(None),
                MaterialPriceItem.name == item.name,
            )
            .first()
        )
    if not mat and not create_if_missing:
        return None, False

    target_cat, mat_status, price = _map_appliance_to_material_fields(item)
    if mat:
        mat.appliance_id = item.id
        mat.category = target_cat
        mat.room_id = item.room_id
        mat.name = item.name
        mat.compare_group = mat.compare_group or item.name
        mat.brand_spec = item.brand_model
        if price > 0 or mat.total_price == 0:
            mat.unit_price = price
            mat.total_price = round(price + (mat.extra_fee or 0.0), 2)
        mat.status = mat_status
        return mat, False

    mat = MaterialPriceItem(
        project_id=item.project_id,
        room_id=item.room_id,
        appliance_id=item.id,
        category=target_cat,
        compare_group=item.name,
        name=item.name,
        brand_spec=item.brand_model,
        unit="台" if target_cat == "电器" else "项",
        quantity=1.0,
        unit_price=price,
        extra_fee=0.0,
        total_price=price,
        paid_amount=price if mat_status == "已结清" else 0.0,
        status=mat_status,
        included_in_budget=True,
        notes=item.buy_timing_note,
    )
    db.add(mat)
    return mat, True


def _serialize_appliances(db: Session, items: list[ApplianceItem]) -> list[ApplianceOut]:
    if not items:
        return []
    ids = [i.id for i in items]
    linked_mats = (
        db.query(MaterialPriceItem)
        .filter(MaterialPriceItem.appliance_id.in_(ids))
        .all()
    )
    mat_by_app = {m.appliance_id: m for m in linked_mats}
    out: list[ApplianceOut] = []
    for item in items:
        dto = ApplianceOut.model_validate(item)
        m = mat_by_app.get(item.id)
        if m:
            dto.synced_material_id = m.id
            dto.synced_material_total = m.total_price
            dto.synced_material_status = m.status
        out.append(dto)
    return out


@router.get("/projects/{project_id}/appliances", response_model=list[ApplianceOut])
def list_appliances(project_id: int, db: Session = Depends(get_db)):
    items = (
        db.query(ApplianceItem)
        .filter(ApplianceItem.project_id == project_id)
        .order_by(ApplianceItem.order_deadline.asc(), ApplianceItem.id.asc())
        .all()
    )
    return _serialize_appliances(db, items)


@router.post("/projects/{project_id}/appliances", response_model=ApplianceOut)
def create_appliance(
    project_id: int,
    payload: ApplianceCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    item = ApplianceItem(project_id=project_id, **payload.model_dump())
    _run_dim_check(db, item)
    db.add(item)
    db.commit()
    recalculate_schedule(db, project_id)
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
    db.refresh(item)
    return _serialize_appliances(db, [item])[0]


@router.patch("/appliances/{item_id}", response_model=ApplianceOut)
def update_appliance(
    item_id: int,
    payload: ApplianceUpdate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    item = db.query(ApplianceItem).filter(ApplianceItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Appliance item not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(item, k, v)
    _run_dim_check(db, item)
    _sync_linked_material(db, item, create_if_missing=False)
    db.commit()
    recalculate_schedule(db, item.project_id)
    evaluate_alerts_and_milestones(db, item.project_id, background_tasks=background_tasks)
    db.refresh(item)
    return _serialize_appliances(db, [item])[0]


@router.delete("/appliances/{item_id}")
def delete_appliance(
    item_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    item = db.query(ApplianceItem).filter(ApplianceItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Appliance item not found")
    db.delete(item)
    db.commit()
    return {"ok": True}


@router.post("/appliances/{item_id}/sync-material", response_model=dict)
def sync_appliance_to_material(
    item_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    item = db.query(ApplianceItem).filter(ApplianceItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Appliance item not found")

    mat, created = _sync_linked_material(db, item, create_if_missing=True)
    db.commit()
    db.refresh(mat)
    return {"created": created, "material_item": MaterialPriceOut.model_validate(mat)}
