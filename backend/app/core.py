"""共用工具：資料庫連線、交易、錯誤格式、登入檢查。"""
import hashlib
import os
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Annotated

from fastapi import Cookie, Depends, Query
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from . import db as database
from .db import many, one, rows, tx, value  # noqa: F401（給其他模組使用）

TAIPEI = timezone(timedelta(hours=8))
SESSION_HOURS = 8
RESET_MINUTES = 30


class Body(BaseModel):
    """請求資料：對外用 camelCase，拒絕多餘欄位以便及早發現打錯字。"""
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid", str_strip_whitespace=True)


class ApiError(Exception):
    def __init__(self, status, code, message, suggestion="", details=None):
        self.status = status
        self.body = {"error": {"code": code, "message": message, "suggestion": suggestion, "details": details or {}}}


def not_found(what="資料"):
    return ApiError(404, "NOT_FOUND", f"找不到{what}", "請重新整理頁面後再試")


# ---------- 資料庫 ----------

# 由 main.py 在啟動時開啟。取用前先確認連線還活著，資料庫重開後會自動重連
pool = ConnectionPool(database.DSN, kwargs=database.OPTIONS, min_size=1, max_size=10, open=False,
                      check=ConnectionPool.check_connection)


def get_db():
    with pool.connection() as db:
        yield db


Db = Annotated[object, Depends(get_db)]


class Paging:
    def __init__(self, page: Annotated[int, Query(ge=1, le=100000)] = 1,
                 page_size: Annotated[int, Query(alias="pageSize", ge=1, le=100)] = 20):
        self.page, self.size = page, page_size

    def run(self, db, select, tail, order, args):
        total = value(db, f"SELECT count(*) {tail}", *args)
        found = rows(db, f"{select} {tail} ORDER BY {order} LIMIT %s OFFSET %s", *args, self.size, (self.page - 1) * self.size)
        return found, total

    def result(self, items, total):
        return {"items": items, "page": self.page, "pageSize": self.size, "total": total}


Page = Annotated[Paging, Depends()]


def like(text):
    return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


# ---------- 時間：資料庫用 TIMESTAMPTZ，對外是 UTC 的 ISO 8601 ----------

def utc(**delta):
    return datetime.now(timezone.utc) + timedelta(**delta)


def to_db(dt):
    """沒有標時區的時間視為台灣時間。"""
    return dt if dt.tzinfo else dt.replace(tzinfo=TAIPEI)


def iso(dt):
    return dt and dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------- 稽核、通知、寄信 ----------

def audit(db, user_id, action, **detail):
    db.execute("INSERT INTO audit_logs(user_id,action,detail) VALUES (%s,%s,%s)",
               (user_id, action, Jsonb(detail)))


def notify(db, user_ids, message):
    many(db, "INSERT INTO notifications(user_id,message) VALUES (%s,%s)", [(u, message) for u in user_ids])


def notify_admins(db, message):
    notify(db, [r["id"] for r in rows(db, "SELECT id FROM users WHERE role='ADMIN' AND status<>'DISABLED'")], message)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def new_reset_link(db, user_id):
    """建立一次性連結，舊連結同時作廢。token 放在 # 後面，不會送到伺服器或留在存取紀錄。"""
    token = secrets.token_urlsafe(32)
    db.execute("UPDATE password_reset_tokens SET used_at=now() WHERE user_id=%s AND used_at IS NULL", (user_id,))
    db.execute("INSERT INTO password_reset_tokens(token_hash,user_id,expires_at) VALUES (%s,%s,%s)",
               (digest(token), user_id, utc(minutes=RESET_MINUTES)))
    return f"{os.environ.get('SITE_URL', 'http://localhost:5173')}/reset-password#{token}"


def send_reset_mail(to, name, link):
    host = os.environ.get("SMTP_HOST")
    if not host:                                   # 開發模式：沒有設定寄信服務時印在終端機
        print(f"[未設定 SMTP_HOST，信件未寄出] {to} 設定密碼：{link}", flush=True)
        return
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = "設定密碼：北護選課預選模擬系統", os.environ["MAIL_FROM"], to
    msg.set_content(f"{name} 您好：\n\n請在 {RESET_MINUTES} 分鐘內開啟以下連結設定密碼，連結只能使用一次。\n\n{link}\n\n若您沒有申請，請忽略此信。")
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587")), timeout=20) as s:
        s.starttls()
        s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
        s.send_message(msg)


# ---------- 登入檢查 ----------

def current_user(db: Db, session: Annotated[str | None, Cookie()] = None):
    user = session and one(db, """SELECT u.*, s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.token_hash=%s AND s.expires_at>%s AND u.status<>'DISABLED'""", digest(session), utc())
    if not user:
        raise ApiError(401, "NOT_LOGGED_IN", "尚未登入或登入已失效", "請重新登入")
    return user


User = Annotated[object, Depends(current_user)]


def require(role, label):
    def check(user: User):
        if user["role"] != role:
            raise ApiError(403, "FORBIDDEN", f"此功能只限{label}使用", "請改用有權限的帳號登入")
        return user
    return check


Admin = Annotated[object, Depends(require("ADMIN", "課程管理者"))]
Student = Annotated[object, Depends(require("STUDENT", "學生"))]
