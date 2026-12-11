import asyncio
from datetime import date, datetime

from ..config import settings
from ..database import SessionLocal
from ..models import Project
from .dag_engine import (
    compose_daily_digest,
    evaluate_alerts_and_milestones,
    recalculate_schedule,
)


def run_daily_scan_once(now: datetime | None = None) -> int:
    """Scan all projects, refresh DAG alerts, and dispatch daily digest."""
    now = now or datetime.now()
    today = now.date()
    db = SessionLocal()
    processed = 0
    try:
        projects = db.query(Project).all()
        for project in projects:
            recalculate_schedule(db, project.id)
            evaluate_alerts_and_milestones(db, project.id, today=today)
            wh = project.webhook_config or {}
            if wh.get("daily_push_enabled", True):
                compose_daily_digest(db, project.id, today=today, force_send=False)
            processed += 1
        return processed
    finally:
        db.close()


async def daily_scheduler_loop() -> None:
    """Lightweight asyncio cron loop checking every 60s for the configured daily push time."""
    last_run_date: date | None = None
    while True:
        try:
            now = datetime.now()
            target_h = int(settings.daily_alert_hour)
            target_m = int(settings.daily_alert_minute)
            if last_run_date != now.date() and (
                now.hour > target_h or (now.hour == target_h and now.minute >= target_m)
            ):
                await asyncio.to_thread(run_daily_scan_once, now)
                last_run_date = now.date()
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
        await asyncio.sleep(60)
