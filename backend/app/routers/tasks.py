from collections import defaultdict, deque
from datetime import date
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import RectificationIssue, Task, TaskDependency
from ..schemas import TaskCreate, TaskDependencyOut, TaskOut, TaskUpdate
from ..services.auth import require_owner
from ..services.dag_engine import evaluate_alerts_and_milestones, recalculate_schedule

router = APIRouter(prefix="/api", tags=["tasks"])


def _creates_dag_cycle(project_tasks: list[int], edges: list[tuple[int, int]]) -> bool:
    """Kahn's algorithm cycle check over candidate DAG edges."""
    task_set = set(project_tasks)
    in_deg = {tid: 0 for tid in task_set}
    adj: dict[int, list[int]] = defaultdict(list)
    for pred, succ in set(edges):
        if pred in task_set and succ in task_set:
            if pred == succ:
                return True
            adj[pred].append(succ)
            in_deg[succ] += 1
    q = deque([tid for tid, deg in in_deg.items() if deg == 0])
    visited = 0
    while q:
        cur = q.popleft()
        visited += 1
        for nxt in adj[cur]:
            in_deg[nxt] -= 1
            if in_deg[nxt] == 0:
                q.append(nxt)
    return visited < len(task_set)


@router.get("/projects/{project_id}/tasks", response_model=dict)
def list_tasks_and_deps(project_id: int, db: Session = Depends(get_db)):
    tasks = db.query(Task).filter(Task.project_id == project_id).order_by(Task.order_index.asc(), Task.id.asc()).all()
    deps = db.query(TaskDependency).filter(TaskDependency.project_id == project_id).all()
    return {
        "tasks": [TaskOut.model_validate(t) for t in tasks],
        "dependencies": [TaskDependencyOut.model_validate(d) for d in deps],
    }


@router.post("/projects/{project_id}/tasks", response_model=TaskOut)
def create_task(
    project_id: int,
    payload: TaskCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    data = payload.model_dump()
    pred_ids: list[int] = data.pop("predecessor_ids", None) or []
    buf_days: int = max(0, int(data.pop("buffer_days", 0) or 0))

    existing_tasks = db.query(Task).filter(Task.project_id == project_id).all()
    valid_task_ids = {t.id for t in existing_tasks}
    max_order = max((t.order_index for t in existing_tasks), default=0)

    task = Task(
        project_id=project_id,
        code=f"custom_{len(existing_tasks) + 1}_{max_order + 1}",
        order_index=max_order + 1,
        **data,
    )
    db.add(task)
    db.flush()

    seen_preds: set[int] = set()
    for pid in pred_ids:
        if pid in valid_task_ids and pid not in seen_preds and pid != task.id:
            seen_preds.add(pid)
            db.add(
                TaskDependency(
                    project_id=project_id,
                    predecessor_id=pid,
                    successor_id=task.id,
                    dependency_type="accepted_to_start",
                    buffer_days=buf_days,
                )
            )

    db.commit()
    db.refresh(task)
    recalculate_schedule(db, project_id)
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
    db.refresh(task)
    return task


@router.patch("/tasks/{task_id}", response_model=TaskOut)
def update_task(
    task_id: int,
    payload: TaskUpdate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    task = db.query(Task).filter(Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    updates = payload.model_dump(exclude_unset=True)
    new_pred_ids: list[int] | None = updates.pop("predecessor_ids", None) if "predecessor_ids" in updates else None

    if updates.get("status") == "accepted":
        open_high = (
            db.query(RectificationIssue)
            .filter(
                RectificationIssue.project_id == task.project_id,
                RectificationIssue.task_id == task.id,
                RectificationIssue.status != "closed",
                RectificationIssue.severity == "high",
            )
            .all()
        )
        if open_high:
            titles = "、".join(i.title for i in open_high[:3])
            raise HTTPException(
                status_code=409,
                detail=f"该工序仍有 {len(open_high)} 项未闭环高风险整改工单（{titles}），请先在「巡检与整改闭环」拍照复检销项后再验收通过。",
            )

    if new_pred_ids is not None:
        proj_task_ids = [t.id for t in db.query(Task).filter(Task.project_id == task.project_id).all()]
        valid_ids = set(proj_task_ids)
        cleaned_preds = [pid for pid in dict.fromkeys(new_pred_ids) if pid in valid_ids]
        other_deps = (
            db.query(TaskDependency)
            .filter(TaskDependency.project_id == task.project_id, TaskDependency.successor_id != task.id)
            .all()
        )
        candidate_edges = [(d.predecessor_id, d.successor_id) for d in other_deps] + [
            (pid, task.id) for pid in cleaned_preds
        ]
        if _creates_dag_cycle(proj_task_ids, candidate_edges):
            raise HTTPException(status_code=400, detail="前置工序设置形成了循环依赖，请检查先后顺序")

        db.query(TaskDependency).filter(
            TaskDependency.project_id == task.project_id,
            TaskDependency.successor_id == task.id,
        ).delete()
        for pid in cleaned_preds:
            db.add(
                TaskDependency(
                    project_id=task.project_id,
                    predecessor_id=pid,
                    successor_id=task.id,
                    dependency_type="accepted_to_start",
                    buffer_days=0,
                )
            )

    for k, v in updates.items():
        setattr(task, k, v)

    if updates.get("status") == "in_progress" and not task.actual_start:
        task.actual_start = date.today()
    if updates.get("status") == "accepted" and not task.actual_end:
        task.actual_end = date.today()

    db.commit()
    recalculate_schedule(db, task.project_id)
    evaluate_alerts_and_milestones(db, task.project_id, background_tasks=background_tasks)
    db.refresh(task)
    return task


@router.delete("/tasks/{task_id}")
def delete_task(
    task_id: int,
    background_tasks: BackgroundTasks,
    _ctx: dict = Depends(require_owner),
    db: Session = Depends(get_db),
):
    task = db.query(Task).filter(Task.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    project_id = task.project_id

    # Bridge direct predecessors -> direct successors before deleting so DAG continuity is preserved
    in_deps = db.query(TaskDependency).filter(TaskDependency.successor_id == task.id).all()
    out_deps = db.query(TaskDependency).filter(TaskDependency.predecessor_id == task.id).all()
    existing_pairs = {
        (d.predecessor_id, d.successor_id)
        for d in db.query(TaskDependency).filter(TaskDependency.project_id == project_id).all()
    }
    for inc in in_deps:
        for out in out_deps:
            pair = (inc.predecessor_id, out.successor_id)
            if inc.predecessor_id != out.successor_id and pair not in existing_pairs:
                existing_pairs.add(pair)
                db.add(
                    TaskDependency(
                        project_id=project_id,
                        predecessor_id=inc.predecessor_id,
                        successor_id=out.successor_id,
                        dependency_type=out.dependency_type,
                        buffer_days=(inc.buffer_days or 0) + (out.buffer_days or 0),
                    )
                )

    db.delete(task)
    db.commit()
    recalculate_schedule(db, project_id)
    evaluate_alerts_and_milestones(db, project_id, background_tasks=background_tasks)
    return {"ok": True, "deleted_id": task_id}
