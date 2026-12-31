from collections.abc import Generator
import logging
import sqlite3
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings

logger = logging.getLogger(__name__)


connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args, future=True)

@event.listens_for(Engine, "connect")
def _enable_sqlite_fk(dbapi_connection, _connection_record):
    if isinstance(dbapi_connection, sqlite3.Connection):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        try:
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
        except sqlite3.OperationalError:
            pass
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _sync_sqlite_missing_columns(target_engine) -> None:
    """Safely add newly introduced nullable/defaulted columns on existing SQLite tables."""
    if not str(target_engine.url).startswith("sqlite"):
        return
    inspector = inspect(target_engine)
    existing_tables = set(inspector.get_table_names())
    with target_engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue
            existing_cols = {c["name"] for c in inspector.get_columns(table.name)}
            for col in table.columns:
                if col.name in existing_cols:
                    continue
                col_type = col.type.compile(dialect=target_engine.dialect)
                default_sql = ""
                if col.default is not None and col.default.is_scalar:
                    val = col.default.arg
                    if isinstance(val, bool):
                        default_sql = f" DEFAULT {1 if val else 0}"
                    elif isinstance(val, (int, float)):
                        default_sql = f" DEFAULT {val}"
                    elif isinstance(val, str):
                        escaped = val.replace("'", "''")
                        default_sql = f" DEFAULT '{escaped}'"
                elif col.default is not None and col.default.is_callable:
                    arg = getattr(col.default, "arg", None)
                    arg_name = getattr(arg, "__name__", "")
                    if "list" in arg_name or arg is list:
                        default_sql = " DEFAULT '[]'"
                    elif "dict" in arg_name or arg is dict:
                        default_sql = " DEFAULT '{}'"
                if not default_sql and col.nullable:
                    default_sql = " DEFAULT NULL"
                if not default_sql:
                    # Skip non-nullable columns without scalar/json defaults to avoid breaking existing rows
                    logger.warning("Cannot auto-migrate non-null column %s.%s without default", table.name, col.name)
                    continue
                stmt = f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {col_type}{default_sql}'
                conn.execute(text(stmt))
                logger.info("Auto-migrated missing column: %s.%s", table.name, col.name)


def init_db() -> None:
    from . import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    _sync_sqlite_missing_columns(engine)
