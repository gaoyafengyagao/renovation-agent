from collections import defaultdict, deque
from datetime import date, timedelta
from fastapi import BackgroundTasks
from sqlalchemy.orm import Session

from .. import database as db_mod
from ..models import (
    ApplianceItem,
    HiddenWorkArchive,
    Notification,
    PaymentMilestone,
    Project,
    RectificationIssue,
    RenovationIdea,
    Task,
    TaskDependency,
)
from .notifier import dispatch_webhook


def recalculate_schedule(db: Session, project_id: int) -> dict:
    """Topological DAG pass to update planned dates, task readiness, and appliance order deadlines."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        return {"updated_tasks": 0, "updated_appliances": 0}

    tasks = db.query(Task).filter(Task.project_id == project_id).order_by(Task.order_index.asc()).all()
    deps = db.query(TaskDependency).filter(TaskDependency.project_id == project_id).all()
    task_map = {t.id: t for t in tasks}

    preds: dict[int, list[TaskDependency]] = defaultdict(list)
    succs: dict[int, list[int]] = defaultdict(list)
    in_degree: dict[int, int] = {t.id: 0 for t in tasks}

    for dep in deps:
        if dep.predecessor_id in task_map and dep.successor_id in task_map:
            preds[dep.successor_id].append(dep)
            succs[dep.predecessor_id].append(dep.successor_id)
            in_degree[dep.successor_id] += 1

    queue = deque([tid for tid, deg in in_degree.items() if deg == 0])
    topo_order: list[int] = []
    while queue:
        cur = queue.popleft()
        topo_order.append(cur)
        for nxt in succs[cur]:
            in_degree[nxt] -= 1
            if in_degree[nxt] == 0:
                queue.append(nxt)

    # Append any remaining tasks in case of unexpected cycle
    seen = set(topo_order)
    for t in tasks:
        if t.id not in seen:
            topo_order.append(t.id)

    updated_tasks = 0
    for tid in topo_order:
        task = task_map[tid]
        if task.status == "skipped":
            continue

        earliest_start = project.start_date
        all_preds_done = True
        for dep in preds[tid]:
            p = task_map[dep.predecessor_id]
            if p.status == "skipped":
                continue
            if p.status != "accepted":
                all_preds_done = False
            ref_end = p.actual_end or p.planned_end or project.start_date
            candidate = ref_end + timedelta(days=1 + max(dep.buffer_days, 0))
            if candidate > earliest_start:
                earliest_start = candidate

        if task.actual_start:
            earliest_start = task.actual_start

        dur = max(task.duration_days or 1, 1)
        planned_end = earliest_start + timedelta(days=dur - 1)
        if task.planned_start != earliest_start or task.planned_end != planned_end:
            task.planned_start = earliest_start
            task.planned_end = planned_end
            updated_tasks += 1

        if task.status == "pending" and all_preds_done:
            task.status = "ready"
        elif task.status == "ready" and not all_preds_done:
            task.status = "pending"

    # Update appliance order deadlines based on linked task
    appliances = db.query(ApplianceItem).filter(ApplianceItem.project_id == project_id).all()
    updated_appliances = 0
    for item in appliances:
        if item.linked_task_id and item.linked_task_id in task_map:
            linked = task_map[item.linked_task_id]
            if linked.planned_start:
                new_deadline = linked.planned_start - timedelta(days=max(item.lead_time_days or 0, 0))
                if item.order_deadline != new_deadline:
                    item.order_deadline = new_deadline
                    updated_appliances += 1

    db.commit()
    return {"updated_tasks": updated_tasks, "updated_appliances": updated_appliances}


def _has_webhook_targets(webhook_config: dict | None) -> bool:
    if not webhook_config:
        return False
    return any(
        bool((webhook_config.get(k) or "").strip())
        for k in ("feishu_url", "wecom_url", "dingtalk_url")
    )


def _deliver_notification_webhooks(webhook_config: dict, notif_ids: list[int]) -> None:
    """Deliver webhook alerts outside the request transaction and persist sent channels."""
    if not notif_ids or not _has_webhook_targets(webhook_config):
        return
    db = db_mod.SessionLocal()
    try:
        notifs = db.query(Notification).filter(Notification.id.in_(notif_ids)).all()
        for n in notifs:
            channels = dispatch_webhook(webhook_config, n.title, n.body)
            if channels != n.sent_channels:
                n.sent_channels = channels
        db.commit()
    finally:
        db.close()


def evaluate_alerts_and_milestones(
    db: Session,
    project_id: int,
    today: date | None = None,
    background_tasks: BackgroundTasks | None = None,
) -> list[Notification]:
    """Evaluate payment gatekeeping and generate proactive countdown/briefing/conflict notifications."""
    today = today or date.today()
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        return []

    tasks = db.query(Task).filter(Task.project_id == project_id).all()
    task_map = {t.id: t for t in tasks}
    open_issues = (
        db.query(RectificationIssue)
        .filter(RectificationIssue.project_id == project_id, RectificationIssue.status != "closed")
        .all()
    )
    high_issues_by_task: dict[int, list[RectificationIssue]] = defaultdict(list)
    for issue in open_issues:
        if issue.task_id and issue.severity == "high":
            high_issues_by_task[issue.task_id].append(issue)

    # 1. Payment milestone gatekeeping
    milestones = db.query(PaymentMilestone).filter(PaymentMilestone.project_id == project_id).all()
    for ms in milestones:
        if ms.status == "paid":
            continue
        if ms.linked_task_id and ms.linked_task_id in task_map:
            t = task_map[ms.linked_task_id]
            if ms.linked_task_id in high_issues_by_task:
                ms.status = "blocked_by_issues"
            elif t.status == "accepted":
                ms.status = "ready_to_pay"
            else:
                ms.status = "unpaid"

    created_notifs: list[Notification] = []

    def _create_once(notif_type: str, severity: str, title: str, body: str, target_url: str = "") -> None:
        exists = (
            db.query(Notification)
            .filter(
                Notification.project_id == project_id,
                Notification.notif_type == notif_type,
                Notification.title == title,
                Notification.is_read.is_(False),
            )
            .first()
        )
        if exists:
            if target_url and not exists.target_url:
                exists.target_url = target_url
            return
        notif = Notification(
            project_id=project_id,
            notif_type=notif_type,
            severity=severity,
            title=title,
            body=body,
            target_url=target_url,
            sent_channels=["in_app"],
        )
        db.add(notif)
        created_notifs.append(notif)

    # 2. Appliance purchase countdown alerts (within 7 days or overdue, not yet ordered)
    appliances = db.query(ApplianceItem).filter(ApplianceItem.project_id == project_id).all()
    for item in appliances:
        if item.status in ("shortlisted", "selected") and item.order_deadline:
            days_left = (item.order_deadline - today).days
            if days_left <= 7:
                sev = "high" if days_left <= 2 else "warning"
                timing_label = f"已逾期 {-days_left} 天" if days_left < 0 else f"还剩 {days_left} 天"
                linked_name = task_map[item.linked_task_id].title if item.linked_task_id in task_map else "对应前置节点"
                _create_once(
                    notif_type="purchase_countdown",
                    severity=sev,
                    title=f"采购/定型号提醒：{item.name}（{timing_label}）",
                    body=(
                        f"最晚需在 {item.order_deadline.isoformat()} 前锁定型号/下单（提前期 {item.lead_time_days} 天），"
                        f"以便配合【{linked_name}】。{item.buy_timing_note}"
                    ),
                    target_url="/appliances",
                )

    # 3. Upcoming task briefing (tasks ready or starting within 2 days)
    adopted_ideas = (
        db.query(RenovationIdea)
        .filter(
            RenovationIdea.project_id == project_id,
            RenovationIdea.status == "决定采用",
            RenovationIdea.linked_task_id.isnot(None),
        )
        .all()
    )
    ideas_by_task: dict[int, list[RenovationIdea]] = defaultdict(list)
    for idea in adopted_ideas:
        if idea.linked_task_id:
            ideas_by_task[idea.linked_task_id].append(idea)

    for t in tasks:
        if t.status in ("ready", "pending") and t.planned_start:
            days_to_start = (t.planned_start - today).days
            if 0 <= days_to_start <= 2:
                idea_note = ""
                if t.id in ideas_by_task:
                    idea_titles = "、".join(i.title for i in ideas_by_task[t.id][:3])
                    idea_note = f"\n💡 关联巧思提醒（别忘交底）：{idea_titles}"
                _create_once(
                    notif_type="entry_briefing",
                    severity="info",
                    title=f"即将进场交底：{t.title}（预计 {t.planned_start.isoformat()}）",
                    body=f"请提前核对材料清单并完成交底：{t.construction_notes or '按验收清单逐项交底'}{idea_note}",
                    target_url=f"/tasks?taskId={t.id}",
                )

    # 4. Hidden work archive reminder (warn until at least 4 wall perspectives are archived)
    hidden_count = db.query(HiddenWorkArchive).filter(HiddenWorkArchive.project_id == project_id).count()
    for t in tasks:
        if t.requires_hidden_archive and t.status in ("in_progress", "rectifying") and hidden_count < 4:
            _create_once(
                notif_type="hidden_archive",
                severity="warning",
                title=f"隐蔽工程留底提醒：{t.title}封槽/覆盖前务必拍齐六面墙",
                body=f"当前处于隐蔽工程施工阶段（已存 {hidden_count} 张），请按房间东/南/西/北/顶/地拍摄带参照物的全景照片存入【隐蔽档案】。",
                target_url="/hidden-works",
            )

    # 5. Payment block alerts
    for ms in milestones:
        if ms.status == "blocked_by_issues":
            _create_once(
                notif_type="payment_block",
                severity="high",
                title=f"暂缓付款预警：{ms.title}",
                body="关联施工节点存在未销项的【严重隐患】整改工单，建议工人复检销项后再支付该笔款项。",
                target_url="/budget",
            )

    # 6. Rectification overdue reminders
    for issue in open_issues:
        if issue.due_date and issue.due_date < today:
            overdue_days = (today - issue.due_date).days
            _create_once(
                notif_type="rectification_overdue",
                severity="high" if issue.severity == "high" else "warning",
                title=f"整改超期催办：{issue.title}（已逾期 {overdue_days} 天）",
                body=f"该隐患原定于 {issue.due_date.isoformat()} 前完成整改，请尽快催促工长处理并拍照复检销项。",
                target_url="/inspect?tab=rectify",
            )

    db.commit()
    for notif in created_notifs:
        db.refresh(notif)

    wh_cfg = dict(project.webhook_config or {})
    notif_ids = [n.id for n in created_notifs]
    if notif_ids and _has_webhook_targets(wh_cfg):
        if background_tasks is not None:
            background_tasks.add_task(_deliver_notification_webhooks, wh_cfg, notif_ids)
        else:
            for notif in created_notifs:
                notif.sent_channels = dispatch_webhook(wh_cfg, notif.title, notif.body)
            db.commit()

    return created_notifs


def compose_daily_digest(db: Session, project_id: int, today: date | None = None, force_send: bool = False) -> dict:
    """Build and optionally dispatch a concise daily renovation digest via configured webhooks."""
    today = today or date.today()
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        return {"title": "", "body": "", "sent_channels": []}

    tasks = db.query(Task).filter(Task.project_id == project_id).all()
    active_tasks = [t for t in tasks if t.status in ("in_progress", "ready")][:4]
    appliances = db.query(ApplianceItem).filter(ApplianceItem.project_id == project_id).all()
    urgent_apps = [
        a for a in appliances
        if a.status in ("shortlisted", "selected") and a.order_deadline and (a.order_deadline - today).days <= 7
    ]
    open_issues = (
        db.query(RectificationIssue)
        .filter(RectificationIssue.project_id == project_id, RectificationIssue.status != "closed")
        .all()
    )
    blocked_ms = (
        db.query(PaymentMilestone)
        .filter(PaymentMilestone.project_id == project_id, PaymentMilestone.status == "blocked_by_issues")
        .all()
    )

    lines: list[str] = [f"日期：{today.isoformat()} · 当前阶段：{project.current_phase}"]
    if active_tasks:
        lines.append("【当前/可推进工序】" + "、".join(t.title for t in active_tasks))
    if urgent_apps:
        app_str = "；".join(f"{a.name}(最晚{a.order_deadline.isoformat()})" for a in urgent_apps[:4])
        lines.append(f"【7日内需定型号/下单】{app_str}")
    if open_issues:
        high_cnt = sum(1 for i in open_issues if i.severity == "high")
        lines.append(f"【待整改隐患】共 {len(open_issues)} 项（含高风险 {high_cnt} 项）")
    if blocked_ms:
        lines.append("【付款拦截】" + "、".join(m.title for m in blocked_ms))
    active_ids = [t.id for t in active_tasks]
    if active_ids:
        active_ideas = (
            db.query(RenovationIdea)
            .filter(
                RenovationIdea.project_id == project_id,
                RenovationIdea.status == "决定采用",
                RenovationIdea.linked_task_id.in_(active_ids),
            )
            .all()
        )
        if active_ideas:
            lines.append("【待落地巧思】" + "；".join(i.title for i in active_ideas[:4]))

    if len(lines) == 1 and not force_send:
        return {"title": "", "body": "", "sent_channels": []}

    title = f"今日装修日报 · {project.name}"
    body = "\n".join(lines)
    channels = dispatch_webhook(project.webhook_config or {}, title, body)
    return {"title": title, "body": body, "sent_channels": channels}
