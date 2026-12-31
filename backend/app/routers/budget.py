from collections import defaultdict
from datetime import date
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import ApplianceItem, BudgetItem, MaterialPriceItem, PaymentMilestone, Project, QuoteAudit
from ..schemas import (
    BudgetItemCreate,
    BudgetItemOut,
    BudgetItemUpdate,
    MaterialPriceOut,
    PaymentMilestoneCreate,
    PaymentMilestoneOut,
    PaymentMilestoneUpdate,
    QuoteAuditOut,
)
from ..services.ai_adapter import audit_quote_async
from ..services.auth import require_owner
from ..services.dag_engine import evaluate_alerts_and_milestones
from ..services.finance_rollup import (
    ROLLUP_ORDER,
    detect_budget_overlaps,
    normalize_category,
    summarize_materials,
)
from ..services.storage import (
    delete_unreferenced_upload_urls,
    extract_text_preview_from_file,
    is_image_filename,
    resolve_upload_path,
    save_upload_attachment,
)

router = APIRouter(prefix="/api", tags=["budget"])


@router.get("/projects/{project_id}/budget", response_model=dict)
def get_budget_overview(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    items = db.query(BudgetItem).filter(BudgetItem.project_id == project_id).order_by(BudgetItem.id.asc()).all()
    mat_items = db.query(MaterialPriceItem).filter(MaterialPriceItem.project_id == project_id).all()
    appliances = db.query(ApplianceItem).filter(ApplianceItem.project_id == project_id).all()
    milestones = db.query(PaymentMilestone).filter(PaymentMilestone.project_id == project_id).order_by(PaymentMilestone.id.asc()).all()
    audits = db.query(QuoteAudit).filter(QuoteAudit.project_id == project_id).order_by(QuoteAudit.created_at.desc()).all()

    total_planned = sum(i.budget_amount for i in items)
    budget_contract = sum(i.contract_amount for i in items)
    budget_paid = sum(i.paid_amount for i in items)
    total_variation = sum(i.contract_amount for i in items if i.is_variation)

    mat_summary = summarize_materials(mat_items)
    mat_confirmed = mat_summary["confirmed_amount"]
    mat_comparing = mat_summary["comparing_amount"]
    mat_paid = mat_summary["total_paid"]

    total_contract = round(budget_contract + mat_confirmed, 2)
    total_paid = round(budget_paid + mat_paid, 2)
    total_projected = round(budget_contract + mat_confirmed + mat_comparing, 2)

    rollup: dict[str, dict[str, float]] = defaultdict(
        lambda: {
            "planned": 0.0,
            "confirmed": 0.0,
            "budget_confirmed": 0.0,
            "material_confirmed": 0.0,
            "comparing": 0.0,
            "paid": 0.0,
        }
    )
    for b in items:
        cat = normalize_category(b.category)
        rollup[cat]["planned"] += b.budget_amount
        rollup[cat]["confirmed"] += b.contract_amount
        rollup[cat]["budget_confirmed"] += b.contract_amount
        rollup[cat]["paid"] += b.paid_amount

    for cat, val in mat_summary["by_category_confirmed"].items():
        rollup[cat]["confirmed"] += val
        rollup[cat]["material_confirmed"] += val
    for cat, val in mat_summary["by_category_comparing"].items():
        rollup[cat]["comparing"] += val
    for cat, val in mat_summary["by_category_paid"].items():
        rollup[cat]["paid"] += val

    ordered_cats = list(ROLLUP_ORDER) + [c for c in rollup.keys() if c not in ROLLUP_ORDER]
    category_rollup = [
        {
            "category": cat,
            "planned": round(rollup[cat]["planned"], 2),
            "confirmed": round(rollup[cat]["confirmed"], 2),
            "budget_confirmed": round(rollup[cat]["budget_confirmed"], 2),
            "material_confirmed": round(rollup[cat]["material_confirmed"], 2),
            "comparing": round(rollup[cat]["comparing"], 2),
            "paid": round(rollup[cat]["paid"], 2),
        }
        for cat in ordered_cats
        if any(rollup[cat][k] > 0 for k in ("planned", "confirmed", "comparing", "paid"))
    ]

    duplicate_warnings = detect_budget_overlaps(items, mat_items, appliances)

    smart_mats = [
        m for m in mat_items
        if m.smart_device_id is not None or m.smart_plan_id is not None or normalize_category(m.category) == "全屋智能"
    ]
    smart_summary = summarize_materials(smart_mats)

    return {
        "summary": {
            "project_total_budget": project.total_budget,
            "total_planned": round(total_planned, 2),
            "total_contract": total_contract,
            "total_paid": total_paid,
            "total_comparing": round(mat_comparing, 2),
            "total_projected": total_projected,
            "total_variation": round(total_variation, 2),
            "over_budget": max(total_contract, total_paid) > project.total_budget,
            "materials_count": len(mat_items),
            "active_compare_groups": mat_summary["active_compare_groups"],
            "excluded_materials_count": mat_summary["excluded_count"],
            "eliminated_materials_count": mat_summary["eliminated_count"],
            "smart_home_total": smart_summary["total_amount"],
            "smart_home_confirmed": smart_summary["confirmed_amount"],
            "smart_home_paid": smart_summary["total_paid"],
            "smart_home_count": len(smart_mats),
        },
        "category_rollup": category_rollup,
        "duplicate_warnings": duplicate_warnings,
        "items": [BudgetItemOut.model_validate(i) for i in items],
        "milestones": [PaymentMilestoneOut.model_validate(m) for m in milestones],
        "audits": [QuoteAuditOut.model_validate(a) for a in audits],
    }


@router.post("/projects/{project_id}/budget/items", response_model=BudgetItemOut)
def create_budget_item(
    project_id: int,
    payload: BudgetItemCreate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    item = BudgetItem(project_id=project_id, **payload.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.patch("/budget/items/{item_id}", response_model=BudgetItemOut)
def update_budget_item(
    item_id: int,
    payload: BudgetItemUpdate,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    item = db.query(BudgetItem).filter(BudgetItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Budget item not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(item, k, v)
    db.commit()
    db.refresh(item)
    return item


@router.delete("/budget/items/{item_id}")
def delete_budget_item(
    item_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    item = db.query(BudgetItem).filter(BudgetItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Budget item not found")
    db.delete(item)
    db.commit()
    return {"ok": True}


@router.post("/budget/items/{item_id}/move-to-materials", response_model=dict)
def move_budget_item_to_materials(
    item_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    """Move an ad-hoc purchase item from BudgetItem into MaterialPriceItem to avoid double counting."""
    item = db.query(BudgetItem).filter(BudgetItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Budget item not found")

    target_cat = normalize_category(item.category)
    price = max(item.contract_amount or 0.0, item.paid_amount or 0.0, item.budget_amount or 0.0)
    paid = item.paid_amount or 0.0
    mat_status = "已结清" if (price > 0 and paid >= price) else ("已付定金" if paid > 0 else "已定未付")

    mat = MaterialPriceItem(
        project_id=item.project_id,
        category=target_cat,
        compare_group=item.item_name,
        name=item.item_name,
        brand_spec="",
        unit="项",
        quantity=1.0,
        unit_price=price,
        extra_fee=0.0,
        total_price=price,
        paid_amount=paid,
        status=mat_status,
        included_in_budget=True,
        notes=item.notes or "由预算台账转入材料价格明细",
    )
    db.add(mat)
    db.delete(item)
    db.commit()
    db.refresh(mat)
    return {"moved": True, "material_item": MaterialPriceOut.model_validate(mat)}


@router.post("/projects/{project_id}/milestones", response_model=PaymentMilestoneOut)
def create_milestone(
    project_id: int,
    payload: PaymentMilestoneCreate,
    background_tasks: BackgroundTasks,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    ms = PaymentMilestone(
        project_id=project_id,
        title=payload.title.strip(),
        amount=round(max(payload.amount, 0.0), 2),
        linked_task_id=payload.linked_task_id,
        status="unpaid",
    )
    db.add(ms)
    db.commit()
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
    db.refresh(ms)
    return ms


@router.patch("/milestones/{milestone_id}", response_model=PaymentMilestoneOut)
def update_milestone(
    milestone_id: int,
    payload: PaymentMilestoneUpdate,
    background_tasks: BackgroundTasks,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    ms = db.query(PaymentMilestone).filter(PaymentMilestone.id == milestone_id).first()
    if not ms:
        raise HTTPException(status_code=404, detail="Milestone not found")
    updates = payload.model_dump(exclude_unset=True)
    revert_unpaid = updates.get("status") == "unpaid"
    for k, v in updates.items():
        setattr(ms, k, v)
    if revert_unpaid:
        ms.paid_at = None
    db.commit()
    evaluate_alerts_and_milestones(db, ms.project_id, background_tasks=background_tasks)
    db.refresh(ms)
    return ms


@router.delete("/milestones/{milestone_id}")
def delete_milestone(
    milestone_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    ms = db.query(PaymentMilestone).filter(PaymentMilestone.id == milestone_id).first()
    if not ms:
        raise HTTPException(status_code=404, detail="Milestone not found")
    db.delete(ms)
    db.commit()
    return {"ok": True}


@router.post("/milestones/{milestone_id}/pay", response_model=PaymentMilestoneOut)
def mark_milestone_paid(
    milestone_id: int,
    background_tasks: BackgroundTasks,
    force: bool = False,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    ms = db.query(PaymentMilestone).filter(PaymentMilestone.id == milestone_id).first()
    if not ms:
        raise HTTPException(status_code=404, detail="Milestone not found")
    evaluate_alerts_and_milestones(db, ms.project_id, background_tasks=background_tasks)
    db.refresh(ms)
    if ms.status == "blocked_by_issues" and not force:
        raise HTTPException(status_code=409, detail="存在未销项的高风险整改工单，系统已拦截付款！请先整改复检。")
    ms.status = "paid"
    ms.paid_at = date.today()
    db.commit()
    db.refresh(ms)
    return ms


@router.post("/projects/{project_id}/quote-audits", response_model=dict)
async def create_quote_audit(
    project_id: int,
    title: str = Form(default="报价单/增项单审核"),
    raw_text: str = Form(default=""),
    file: UploadFile | None = File(default=None),
    files: list[UploadFile] = File(default=[]),
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    url = ""
    image_paths = []
    attachments: list[dict] = []
    extracted_texts: list[str] = []

    incoming: list[UploadFile] = []
    if file and ((file.filename or "").strip() or (file.content_type or "").strip()):
        incoming.append(file)
    for f in files:
        if f and ((f.filename or "").strip() or (f.content_type or "").strip()):
            incoming.append(f)

    for f in incoming:
        meta = await save_upload_attachment(f, "quotes")
        p = resolve_upload_path(meta["url"])
        if is_image_filename(meta["url"]):
            if not url:
                url = meta["url"]
            else:
                attachments.append(meta)
            if p:
                image_paths.append(p)
        else:
            attachments.append(meta)
            if p:
                txt = extract_text_preview_from_file(p, max_chars=8000)
                if txt:
                    extracted_texts.append(f"[附件 {meta['name']}]\n{txt}")

    effective_text = raw_text
    if extracted_texts:
        joined = "\n\n".join(extracted_texts)
        effective_text = f"{raw_text}\n\n{joined}".strip() if raw_text.strip() else joined

    res = await audit_quote_async(
        project.ai_config,
        project.area_sqm,
        project.renovation_mode,
        effective_text,
        image_paths,
        db=db,
        project_id=project_id,
    )
    audit = QuoteAudit(
        project_id=project_id,
        title=title,
        source_image_url=url,
        raw_text=effective_text,
        audit_summary=res.get("audit_summary", ""),
        risk_items=res.get("risk_items", []),
        attachments=attachments,
    )
    db.add(audit)
    db.commit()
    db.refresh(audit)
    return {"audit": QuoteAuditOut.model_validate(audit), "provider_used": res.get("provider_used", "demo_fallback")}


@router.delete("/quote-audits/{audit_id}")
def delete_quote_audit(
    audit_id: int,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    audit = db.query(QuoteAudit).filter(QuoteAudit.id == audit_id).first()
    if not audit:
        raise HTTPException(status_code=404, detail="Quote audit not found")
    candidates = [audit.source_image_url] + [
        a.get("url", "") for a in (audit.attachments or []) if isinstance(a, dict)
    ]
    db.delete(audit)
    db.commit()
    delete_unreferenced_upload_urls(db, candidates)
    return {"ok": True}
