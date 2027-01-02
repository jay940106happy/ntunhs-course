"""排程：學期封存、備份、清除過期資料。每小時檢查一次。"""
import asyncio
import glob
import logging
import os
import subprocess
from datetime import datetime, timedelta

from psycopg.conninfo import conninfo_to_dict, make_conninfo

from . import db as database
from .core import (
    TAIPEI,
    ApiError,
    audit,
    not_found,
    notify_admins,
    one,
    rows,
    tx,
    utc,
    value,
)

log = logging.getLogger("uvicorn.error")
KEEP_BACKUPS, KEEP_AUDIT_DAYS = 30, 400                      # 稽核日誌至少要留 1 年


def archive_term(db, code, admin_id=None):
    with tx(db):
        term = one(db, "SELECT * FROM terms WHERE code=%s", code)
        if not term:
            raise not_found("學期")
        if term["archived_at"]:
            raise ApiError(409, "TERM_ARCHIVED", "這個學期已經封存", "不需要重試")
        if not term["archive_at"] or term["archive_at"] > utc():
            raise ApiError(409, "ARCHIVE_NOT_DUE", "尚未到封存日期", "請先確認學期的封存日期")
        lists = value(db, "SELECT count(*) FROM preselection_lists WHERE term_code=%s", code)
        sims = value(db, "SELECT count(*) FROM simulations s JOIN preselection_lists l ON l.id=s.list_id WHERE l.term_code=%s", code)
        db.execute("UPDATE terms SET archived_at=now() WHERE code=%s", (code,))
        audit(db, admin_id, "ARCHIVE", term=code, lists=lists, simulations=sims)


def archive_due(db):
    for t in rows(db, "SELECT code FROM terms WHERE archived_at IS NULL AND archive_at<=%s", utc()):
        try:
            archive_term(db, t["code"])
        except Exception as e:
            log.exception("封存 %s 失敗", t["code"])
            with tx(db):
                audit(db, None, "ARCHIVE_FAILED", term=t["code"], reason=str(e))
                notify_admins(db, f"{t['code']} 學期封存失敗，資料未變更。請到「學期設定」重試。")


def clean(db):
    with tx(db):
        db.execute("DELETE FROM sessions WHERE expires_at<=%s", (utc(),))
        db.execute("DELETE FROM password_reset_tokens WHERE expires_at<=%s", (utc(days=-1),))
        db.execute("DELETE FROM audit_logs WHERE created_at<=%s", (utc(days=-KEEP_AUDIT_DAYS),))


def backup(db):
    """用 pg_dump 備份，還原用 pg_restore。主機要裝 PostgreSQL 用戶端工具。"""
    folder = os.environ.get("BACKUP_DIR")
    if not folder:
        return
    os.makedirs(folder, exist_ok=True)
    today = datetime.now(TAIPEI).date()
    path = os.path.join(folder, f"app-{today}.dump")
    if not os.path.exists(path):
        info = conninfo_to_dict(database.DSN)
        env = {**os.environ, "PGPASSWORD": info.pop("password", os.environ.get("PGPASSWORD", ""))}   # 密碼不放進指令列
        subprocess.run(["pg_dump", "--format=custom", f"--file={path}.tmp", f"--dbname={make_conninfo(**info)}"],
                       env=env, check=True)
        os.replace(path + ".tmp", path)                      # 完整寫好才改名，不會留下半份備份
    oldest = f"app-{today - timedelta(days=KEEP_BACKUPS)}.dump"
    for old in glob.glob(os.path.join(glob.escape(folder), "app-????-??-??.dump")):
        if os.path.basename(old) < oldest:
            os.remove(old)


def run_once():
    db = database.connect()
    try:
        for job in (archive_due, clean, backup):
            try:
                job(db)
            except Exception:
                log.exception("排程 %s 失敗", job.__name__)
    finally:
        db.close()


async def loop():
    while True:
        await asyncio.to_thread(run_once)
        await asyncio.sleep(3600)
