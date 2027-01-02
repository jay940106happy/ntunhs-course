"""PostgreSQL 連線、交易與查詢工具。連線位置由環境變數 DATABASE_URL（可寫在 .env）指定。"""
import os
from contextlib import contextmanager
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import dict_row

ROOT = Path(__file__).parent.parent
load_dotenv(ROOT / ".env")
DSN = os.environ.get("DATABASE_URL", "postgresql://postgres@localhost:5432/course_sim")
OPTIONS = {"autocommit": True, "row_factory": dict_row}
WRITE_LOCK = 1160                       # 任意固定數字，所有寫入交易共用


def connect():
    return psycopg.connect(DSN, connect_timeout=10, **OPTIONS)


@contextmanager
def tx(db):
    """寫入交易，一次只讓一個進行，「檢查後寫入」（衝堂、學分、封存）才不會被另一個請求插隊。
    每筆交易只有幾毫秒，學校專題的使用量足夠；讀取不受影響。"""
    with db.transaction():
        db.execute("SELECT pg_advisory_xact_lock(%s)", (WRITE_LOCK,))
        yield


def one(db, sql_text, *args):
    return db.execute(sql_text, args or None).fetchone()


def rows(db, sql_text, *args):
    return db.execute(sql_text, args or None).fetchall()


def value(db, sql_text, *args):
    """第一列的第一欄；沒有資料時回傳 None。"""
    row = one(db, sql_text, *args)
    return next(iter(row.values())) if row else None


def many(db, sql_text, args):
    with db.cursor() as cur:
        cur.executemany(sql_text, args)


def insert(db, table, values):
    """新增一列並回傳 id。表名與欄位名一律以識別字跳脫，值一律參數化。"""
    query = sql.SQL("INSERT INTO {} ({}) VALUES ({}) RETURNING id").format(
        sql.Identifier(table),
        sql.SQL(",").join(map(sql.Identifier, values)),
        sql.SQL(",").join(sql.Placeholder() * len(values)))
    return value(db, query, *values.values())


def update(db, table, row_id, changes):
    """依 id 更新指定欄位。跳脫與參數化方式同 insert。"""
    assignments = sql.SQL(",").join(sql.SQL("{}=%s").format(sql.Identifier(k)) for k in changes)
    query = sql.SQL("UPDATE {} SET {} WHERE id=%s").format(sql.Identifier(table), assignments)
    # 誤報：query 是 psycopg.sql 組合物件，識別字已跳脫、值已參數化（本專案未使用 SQLAlchemy）
    # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query
    db.execute(query, (*changes.values(), row_id))


def create_database():
    """資料庫不存在就建立（帳號需有建立資料庫的權限）。"""
    name = conninfo_to_dict(DSN)["dbname"]
    with psycopg.connect(make_conninfo(DSN, dbname="postgres"), connect_timeout=10, **OPTIONS) as db:
        if not one(db, "SELECT 1 FROM pg_database WHERE datname=%s", name):
            query = sql.SQL("CREATE DATABASE {} ENCODING 'UTF8' TEMPLATE template0").format(sql.Identifier(name))
            # 誤報：query 是 psycopg.sql 組合物件，識別字已跳脫、值已參數化（本專案未使用 SQLAlchemy）
            # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query
            db.execute(query)


def create_schema(db):
    with tx(db):
        if value(db, "SELECT to_regclass('offerings')") is None:
            db.execute((ROOT / "schema.sql").read_text(encoding="utf-8"))
        db.execute((ROOT / "waitlist.sql").read_text(encoding="utf-8"))
