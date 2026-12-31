"""登入、個人設定、通知。"""
import os
import re
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, BackgroundTasks, Response
from pydantic import Field

from .core import (
    SESSION_HOURS,
    ApiError,
    Body,
    Db,
    Page,
    User,
    audit,
    digest,
    iso,
    new_reset_link,
    notify_admins,
    one,
    send_reset_mail,
    tx,
    utc,
    value,
)

router = APIRouter(tags=["登入與個人"])
hasher = PasswordHasher()
DUMMY_HASH = hasher.hash("dummy")
MAX_FAILS = 5


def password_ok(hashed, password):
    try:
        return hasher.verify(hashed or DUMMY_HASH, password) and hashed is not None
    except VerificationError:
        return False


def hash_new_password(password):
    if len(password) < 8 or not re.search("[A-Za-z]", password) or not re.search("[0-9]", password):
        raise ApiError(400, "WEAK_PASSWORD", "新密碼不符合規則", "密碼至少 8 碼，且必須包含英文字母和數字")
    return hasher.hash(password)


def check_email(email):
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise ApiError(400, "VALIDATION_ERROR", "電子郵件格式不正確", "請輸入例如 name@example.com 的格式",
                       {"fields": {"email": "格式不正確"}})
    return email


def user_json(db, u):
    dept = u["department_id"] and one(db, "SELECT name FROM departments WHERE id=%s", u["department_id"])["name"]
    return {"id": u["id"], "loginId": u["login_id"], "name": u["name"], "role": u["role"], "status": u["status"],
            "email": u["email"], "departmentId": u["department_id"], "department": dept, "grade": u["grade"]}


class Login(Body):
    login_id: str = Field(max_length=30)
    password: str = Field(max_length=200)


@router.post("/auth/login")
def login(body: Login, response: Response, db: Db):
    u = one(db, "SELECT * FROM users WHERE login_id=%s", body.login_id)
    if u and u["status"] == "DISABLED":
        raise ApiError(403, "ACCOUNT_DISABLED", "帳號已停用", "請聯絡課程管理者")
    locked = ApiError(403, "ACCOUNT_LOCKED", f"連續登入失敗 {MAX_FAILS} 次，帳號已鎖定", "請聯絡課程管理者解鎖")
    if u and u["status"] == "LOCKED":
        raise locked
    if not password_ok(u and u["password_hash"], body.password):
        details = {}
        if u:
            with tx(db):
                fails = value(db, "UPDATE users SET failed_count=failed_count+1 WHERE id=%s RETURNING failed_count", u["id"])
                audit(db, u["id"], "LOGIN_FAILED")
                if fails == MAX_FAILS:
                    db.execute("UPDATE users SET status='LOCKED' WHERE id=%s", (u["id"],))
                    db.execute("DELETE FROM sessions WHERE user_id=%s", (u["id"],))
                    audit(db, u["id"], "ACCOUNT_LOCKED")
                    notify_admins(db, f"帳號 {u['login_id']}（{u['name']}）連續登入失敗 {MAX_FAILS} 次，已鎖定。")
            if fails >= MAX_FAILS:
                raise locked
            details = {"remainingAttempts": MAX_FAILS - fails}
        raise ApiError(401, "LOGIN_FAILED", "帳號或密碼錯誤", "請確認後再試，或使用「忘記密碼」", details)
    token = secrets.token_urlsafe(32)
    with tx(db):
        # 驗證密碼期間帳號可能剛被鎖定或停用，所以再確認一次
        if not db.execute("UPDATE users SET failed_count=0 WHERE id=%s AND status='ACTIVE'", (u["id"],)).rowcount:
            raise locked
        db.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (%s,%s,%s)",
                   (digest(token), u["id"], utc(hours=SESSION_HOURS)))
        audit(db, u["id"], "LOGIN")
    response.set_cookie("session", token, max_age=SESSION_HOURS * 3600, httponly=True, samesite="lax", path="/api",
                        secure=os.environ.get("COOKIE_SECURE", "1") == "1")
    return {"user": user_json(db, u)}


@router.post("/auth/logout", status_code=204)
def logout(response: Response, user: User, db: Db):
    with tx(db):
        db.execute("DELETE FROM sessions WHERE token_hash=%s", (user["token_hash"],))
        audit(db, user["id"], "LOGOUT")
    response.delete_cookie("session", path="/api")


class Forgot(Body):
    login_id: str = Field(max_length=30)


@router.post("/auth/forgot-password")
def forgot_password(body: Forgot, tasks: BackgroundTasks, db: Db):
    with tx(db):
        u = one(db, "SELECT * FROM users WHERE login_id=%s AND status<>'DISABLED'", body.login_id)
        # 一分鐘內申請過就不再寄，避免被用來大量寄信
        recent = u and one(db, "SELECT 1 FROM password_reset_tokens WHERE user_id=%s AND used_at IS NULL AND expires_at>%s",
                           u["id"], utc(minutes=29))
        if u and not recent:
            tasks.add_task(send_reset_mail, u["email"], u["name"], new_reset_link(db, u["id"]))
    return {"message": "如果帳號存在，重設密碼的連結已寄到登記的信箱。"}


class Reset(Body):
    token: str = Field(max_length=200)
    new_password: str = Field(max_length=200)


@router.post("/auth/reset-password", status_code=204)
def reset_password(body: Reset, db: Db):
    hashed = hash_new_password(body.new_password)
    with tx(db):
        t = one(db, """UPDATE password_reset_tokens SET used_at=now()
            WHERE token_hash=%s AND used_at IS NULL AND expires_at>%s RETURNING user_id""", digest(body.token), utc())
        if not t:
            raise ApiError(400, "INVALID_TOKEN", "連結已過期或已使用", "請重新申請重設密碼")
        db.execute("UPDATE users SET password_hash=%s WHERE id=%s", (hashed, t["user_id"]))
        db.execute("DELETE FROM sessions WHERE user_id=%s", (t["user_id"],))
        audit(db, t["user_id"], "PASSWORD_RESET")


@router.get("/me")
def me(user: User, db: Db):
    unread = value(db, "SELECT count(*) FROM notifications WHERE user_id=%s AND read_at IS NULL", user["id"])
    return {**user_json(db, user), "unreadNotifications": unread}


class EditMe(Body):
    email: str = Field(max_length=255)
    current_password: str = Field(max_length=200)


def confirm_password(user, password):
    if not password_ok(user["password_hash"], password):
        raise ApiError(400, "WRONG_PASSWORD", "目前密碼不正確", "請重新輸入目前使用的密碼")


@router.patch("/me")
def edit_me(body: EditMe, user: User, db: Db):
    check_email(body.email)
    confirm_password(user, body.current_password)
    with tx(db):
        db.execute("UPDATE users SET email=%s WHERE id=%s", (body.email, user["id"]))
        audit(db, user["id"], "PROFILE_UPDATE")
    return user_json(db, one(db, "SELECT * FROM users WHERE id=%s", user["id"]))


class EditPassword(Body):
    current_password: str = Field(max_length=200)
    new_password: str = Field(max_length=200)


@router.put("/me/password", status_code=204)
def edit_password(body: EditPassword, user: User, db: Db):
    confirm_password(user, body.current_password)
    hashed = hash_new_password(body.new_password)
    with tx(db):
        db.execute("UPDATE users SET password_hash=%s WHERE id=%s", (hashed, user["id"]))
        db.execute("DELETE FROM sessions WHERE user_id=%s AND token_hash<>%s", (user["id"], user["token_hash"]))
        audit(db, user["id"], "PASSWORD_CHANGE")


@router.get("/me/notifications")
def notifications(user: User, db: Db, page: Page):
    found, total = page.run(db, "SELECT *", "FROM notifications WHERE user_id=%s", "id DESC", [user["id"]])
    return page.result([{"id": n["id"], "message": n["message"], "readAt": iso(n["read_at"]),
                         "createdAt": iso(n["created_at"])} for n in found], total)


@router.post("/me/notifications/{notification_id}/read", status_code=204)
def read_notification(notification_id: int, user: User, db: Db):
    db.execute("UPDATE notifications SET read_at=now() WHERE id=%s AND user_id=%s AND read_at IS NULL",
               (notification_id, user["id"]))


@router.post("/me/notifications/read-all", status_code=204)
def read_all_notifications(user: User, db: Db):
    """只標記目前登入者的通知，不能影響其他帳號。"""
    db.execute("UPDATE notifications SET read_at=now() WHERE user_id=%s AND read_at IS NULL", (user["id"],))
