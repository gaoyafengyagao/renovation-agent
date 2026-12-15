from datetime import date
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import RectificationIssue, Task, TaskDependency
from ..schemas import TaskCreate, TaskDependencyOut, TaskOut, TaskUpdate
from ..services.dag_engine import evaluate_alerts_and_milestones, recalculate_schedule

router = APIRouter(prefix="/api", tags=["tasks"])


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
    max_order = db.query(Task).filter(Task.project_id == project_id).count()
    task = Task(
        project_id=project_id,
        code=f"custom_{max_order + 1}",
        order_index=max_order + 1,
        **payload.model_dump(),
    )
    db.add(task)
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
