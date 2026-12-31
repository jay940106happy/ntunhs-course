"""課程、匯入、帳號、學期管理（課程管理者）。"""
import csv
import io
import os
import re
from collections import defaultdict
from datetime import datetime
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, BackgroundTasks, Form, UploadFile
from psycopg.types.json import Jsonb
from pydantic import Field

from .account import check_email, user_json
from .core import (
    TAIPEI,
    Admin,
    ApiError,
    Body,
    Db,
    Page,
    audit,
    iso,
    like,
    new_reset_link,
    not_found,
    notify,
    one,
    rows,
    send_reset_mail,
    to_db,
    tx,
    value,
)
from .courses import get_offering, to_json
from .db import connect
from .import_courses import check_header, ensure_term, import_row, import_rows
from .jobs import archive_term
from .preselection import open_term, renumber

router = APIRouter(prefix="/admin")
MAX_UPLOAD = 20 * 1024 * 1024
TermCode = Annotated[str, Field(pattern=r"^\d{3}[12]$")]


def invalid(message, field=None):
    return ApiError(400, "VALIDATION_ERROR", message, "請修正後再送出", {"fields": {field: message}} if field else {})


def department_name(db, department_id):
    d = one(db, "SELECT name FROM departments WHERE id=%s", department_id)
    if not d:
        raise invalid("系所不存在", "departmentId")
    return d["name"]


# ---------- 課程 ----------

class Slot(Body):
    weekday: int = Field(ge=1, le=7)
    periods: list[Annotated[int, Field(ge=1, le=14)]] = Field(min_length=1, max_length=14)


class Offering(Body):
    term: TermCode
    full_code: Annotated[str, Field(pattern=r"^[0-9A-Z]{14}$")]
    name_zh: str = Field(min_length=1, max_length=200)
    name_en: str | None = Field(None, max_length=300)
    credits: int = Field(ge=0, le=30)
    category: str = Field(min_length=1, max_length=30)
    department_id: int
    program: str = Field(min_length=1, max_length=50)
    grade: int = Field(ge=1, le=7)
    class_name: str = Field(min_length=1, max_length=50)
    teacher_names: list[Annotated[str, Field(min_length=1, max_length=50, pattern="^[^,]+$")]] = Field([], max_length=50)
    slots: list[Slot] = Field(min_length=1, max_length=7)
    week_text: str = Field("全18週", max_length=100)
    classroom: str | None = Field(None, max_length=100)
    capacity: int | None = Field(None, ge=0, le=100000)      # 不填 = 沿用原值，新課程則用假設值
    enrolled: int | None = Field(None, ge=0, le=100000)      # 不填 = 沿用原值
    remark: str | None = Field(None, max_length=2000)
    summary: str | None = Field(None, max_length=10000)


def save_offering(db, b, old=None):
    """轉成匯入用的欄位，和 CSV 匯入走同一套驗證與更新規則。"""
    enrolled, seen_at = b.enrolled, datetime.now(TAIPEI).isoformat(timespec="seconds")
    if old and enrolled in (None, old["enrolled"]):
        enrolled, seen_at = old["enrolled"], old["seats_as_of"]
    capacity, source = b.capacity, "ADMIN"
    if old and capacity in (None, old["capacity"]):          # 沒改名額就保留原本的來源標示
        capacity, source = old["capacity"], old["capacity_source"]
    text = {
        "課程全碼": b.full_code, "課程名稱": b.name_zh, "英文名稱": b.name_en, "學分": b.credits, "課別": b.category,
        "系所": department_name(db, b.department_id), "學制": b.program, "年級": b.grade, "班級": b.class_name,
        "教師": ",".join(b.teacher_names), "上課時間": ";".join(
            "一二三四五六日"[s.weekday - 1] + ",".join(map(str, s.periods)) for s in b.slots),
        "上課週次": b.week_text, "教室": b.classroom, "名額上限": capacity, "已選人數": enrolled, "資料時間": seen_at,
        "備註": b.remark, "課程摘要": b.summary}
    try:
        import_row(db, b.term, {k: "" if v is None else str(v) for k, v in text.items()}, source)
    except ValueError as e:
        raise invalid(str(e))
    return one(db, "SELECT id FROM offerings WHERE term_code=%s AND full_code=%s AND deleted_at IS NULL", b.term, b.full_code)["id"]


def active_offering(db, offering_id):
    o = get_offering(db, offering_id)
    open_term(db, o["term_code"])
    return o


@router.post("/offerings", tags=["課程管理"], status_code=201)
def create_offering(body: Offering, user: Admin, db: Db):
    with tx(db):
        open_term(db, body.term)
        if one(db, "SELECT 1 FROM offerings WHERE term_code=%s AND full_code=%s AND deleted_at IS NULL", body.term, body.full_code):
            raise ApiError(409, "OFFERING_EXISTS", "課程已存在", "請改用修改功能")
        oid = save_offering(db, body)
        audit(db, user["id"], "OFFERING_CREATE", offeringId=oid, fullCode=body.full_code)
    return to_json(db, [get_offering(db, oid)], detail=True)[0]


@router.put("/offerings/{offering_id}", tags=["課程管理"])
def update_offering(offering_id: int, body: Offering, user: Admin, db: Db):
    with tx(db):
        old = active_offering(db, offering_id)
        if (body.term, body.full_code) != (old["term_code"], old["full_code"]):
            raise invalid("學期和課程全碼不能修改，請刪除後重新新增", "fullCode")
        save_offering(db, body, old)
        audit(db, user["id"], "OFFERING_UPDATE", offeringId=offering_id, fullCode=body.full_code)
    return to_json(db, [get_offering(db, offering_id)], detail=True)[0]


@router.delete("/offerings/{offering_id}", tags=["課程管理"])
def delete_offering(offering_id: int, user: Admin, db: Db):
    with tx(db):
        o = active_offering(db, offering_id)
        affected = rows(db, """SELECT l.id, l.student_id FROM preselection_items i JOIN preselection_lists l ON l.id=i.list_id
                               WHERE i.offering_id=%s""", offering_id)
        db.execute("UPDATE offerings SET deleted_at=now() WHERE id=%s", (offering_id,))
        db.execute("DELETE FROM preselection_items WHERE offering_id=%s", (offering_id,))
        for a in affected:
            renumber(db, a["id"])
        notify(db, [a["student_id"] for a in affected], f"「{o['name_zh']}」（{o['class_name']}）已被刪除，並從你的預選清單移除。")
        audit(db, user["id"], "OFFERING_DELETE", offeringId=offering_id, fullCode=o["full_code"], affected=len(affected))
    return {"affectedStudents": len(affected)}


# ---------- 匯入 ----------

def read_upload(name, data):
    ext = os.path.splitext(name.lower())[1]
    if ext == ".csv":
        for encoding in ("utf-8-sig", "cp950"):
            try:
                text = data.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ValueError("檔案編碼必須是 UTF-8 或 Big5")
        reader = csv.DictReader(io.StringIO(text, newline=""))
        fields, found = reader.fieldnames, list(reader)
    elif ext == ".xlsx":
        from contextlib import closing

        from openpyxl import load_workbook
        try:
            with closing(load_workbook(io.BytesIO(data), read_only=True, data_only=True)) as book:
                sheet = book.worksheets[0]
                table = [["" if c is None else str(c) for c in r] for r in sheet.iter_rows(values_only=True)]
        except Exception as exc:
            raise ValueError("無法讀取 Excel 檔案，檔案可能已損毀") from exc
        fields = table[0] if table else []
        found = [dict(zip(fields, r)) for r in table[1:]]
    else:
        raise ValueError("只接受 .csv 或 .xlsx 檔案")
    check_header(fields)
    return found


def run_import(job_id, term, found, admin_id):
    db = connect()
    try:
        created, updated, errors = import_rows(db, term, found, job_id)
        with tx(db):
            audit(db, admin_id, "IMPORT", jobId=job_id, term=term, created=created, updated=updated, failed=len(errors))
    except Exception as e:
        db.execute("UPDATE import_jobs SET status='FAILED',errors=%s,finished_at=now() WHERE id=%s",
                   (Jsonb([{"row": None, "reason": f"系統錯誤，匯入中斷：{e}"}]), job_id))
        raise
    finally:
        db.close()


@router.post("/imports", tags=["課程匯入"], status_code=202)
def start_import(file: UploadFile, term: Annotated[str, Form(pattern=r"^\d{3}[12]$")], user: Admin, db: Db, tasks: BackgroundTasks):
    data = file.file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise ApiError(400, "INVALID_FILE", "檔案超過 20 MB", "請分成多個檔案上傳")
    try:
        found = read_upload(file.filename or "", data)
        with tx(db):
            if one(db, "SELECT 1 FROM import_jobs WHERE status='RUNNING'"):
                raise ApiError(409, "IMPORT_RUNNING", "另一個匯入正在執行", "請等它完成後再試")
            ensure_term(db, term)
            job_id = value(db, "INSERT INTO import_jobs(admin_id,term_code,file_name) VALUES (%s,%s,%s) RETURNING id",
                           user["id"], term, os.path.basename(file.filename))
    except ValueError as e:
        raise ApiError(400, "INVALID_FILE", str(e), "請依照匯入頁面列出的欄位整理檔案")
    tasks.add_task(run_import, job_id, term, found, user["id"])
    return {"jobId": job_id}


@router.get("/imports/{job_id}", tags=["課程匯入"])
def import_status(job_id: int, user: Admin, db: Db):
    j = one(db, "SELECT * FROM import_jobs WHERE id=%s", job_id)
    if not j:
        raise not_found("匯入紀錄")
    return {"id": j["id"], "term": j["term_code"], "fileName": j["file_name"], "status": j["status"],
            "created": j["created_count"], "updated": j["updated_count"], "failed": j["failed_count"],
            "errors": j["errors"], "createdAt": iso(j["created_at"]), "finishedAt": iso(j["finished_at"])}


# ---------- 帳號 ----------

class NewUser(Body):
    login_id: Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,30}$")]
    name: str = Field(min_length=1, max_length=50)
    role: Literal["ADMIN", "STUDENT"]
    email: str = Field(max_length=255)
    department_id: int | None = None
    grade: int | None = Field(None, ge=1, le=7)


class EditUser(Body):
    name: str = Field(None, min_length=1, max_length=50)
    role: Literal["ADMIN", "STUDENT"] = None
    email: str = Field(None, max_length=255)
    department_id: int | None = None
    grade: int | None = Field(None, ge=1, le=7)
    status: Literal["ACTIVE", "DISABLED"] = None


def check_user(db, u):
    check_email(u["email"])
    if u["role"] == "STUDENT" and (u["department_id"] is None or u["grade"] is None):
        raise invalid("學生必須填寫系所和年級", "departmentId")
    if u["department_id"] is not None:
        department_name(db, u["department_id"])


def get_user(db, user_id):
    u = one(db, "SELECT * FROM users WHERE id=%s", user_id)
    if not u:
        raise not_found("帳號")
    return u


@router.get("/users", tags=["帳號管理"])
def list_users(user: Admin, db: Db, page: Page, keyword: str = "", role: str = "", status: str = ""):
    where, args = ["1=1"], []
    if keyword.strip():
        where.append("(login_id ILIKE %s ESCAPE '\\' OR name ILIKE %s ESCAPE '\\')")
        args += [like(keyword.strip())] * 2
    for column, criterion in (("role", role), ("status", status)):
        if criterion:
            where.append(f"{column}=%s")
            args.append(criterion)
    found, total = page.run(db, "SELECT *", f"FROM users WHERE {' AND '.join(where)}", "login_id", args)
    return page.result([user_json(db, u) for u in found], total)


@router.post("/users", tags=["帳號管理"], status_code=201)
def create_user(body: NewUser, user: Admin, db: Db, tasks: BackgroundTasks):
    data = body.model_dump()
    with tx(db):
        check_user(db, data)
        if one(db, "SELECT 1 FROM users WHERE login_id=%s", body.login_id):
            raise ApiError(409, "USER_EXISTS", "帳號重複", "請確認學號或員工編號")
        uid = value(db, f"INSERT INTO users({','.join(data)}) VALUES ({','.join(['%s'] * len(data))}) RETURNING id", *data.values())
        link = new_reset_link(db, uid)
        audit(db, user["id"], "USER_CREATE", userId=uid)
    tasks.add_task(send_reset_mail, body.email, body.name, link)
    return user_json(db, get_user(db, uid))


@router.patch("/users/{user_id}", tags=["帳號管理"])
def update_user(user_id: int, body: EditUser, user: Admin, db: Db):
    change = body.model_dump(exclude_unset=True)
    if not change:
        raise invalid("沒有要修改的欄位")
    if user_id == user["id"] and ("role" in change or "status" in change):
        raise ApiError(409, "CANNOT_EDIT_SELF", "不能停用自己或變更自己的角色", "請由其他課程管理者操作")
    with tx(db):
        check_user(db, {**dict(get_user(db, user_id)), **change})
        if change.get("status") == "ACTIVE":
            change["failed_count"] = 0
        db.execute(f"UPDATE users SET {','.join(k + '=%s' for k in change)} WHERE id=%s", (*change.values(), user_id))
        if change.get("status") == "DISABLED":
            db.execute("DELETE FROM sessions WHERE user_id=%s", (user_id,))
            db.execute("UPDATE password_reset_tokens SET used_at=now() WHERE user_id=%s AND used_at IS NULL", (user_id,))
        audit(db, user["id"], "USER_UPDATE", userId=user_id, fields=sorted(change), status=change.get("status"))
    return user_json(db, get_user(db, user_id))


@router.post("/users/{user_id}/password-reset", tags=["帳號管理"], status_code=204)
def reset_user_password(user_id: int, user: Admin, db: Db, tasks: BackgroundTasks):
    with tx(db):
        u = get_user(db, user_id)
        if u["status"] == "DISABLED":
            raise ApiError(409, "ACCOUNT_DISABLED", "帳號已停用", "請先啟用帳號")
        link = new_reset_link(db, user_id)
        audit(db, user["id"], "PASSWORD_RESET_SENT", userId=user_id)
    tasks.add_task(send_reset_mail, u["email"], u["name"], link)


# ---------- 學期 ----------

class Term(Body):
    name: str = Field(min_length=1, max_length=50)
    archive_at: datetime | None = None


class CreditRule(Body):
    department_id: int | None = None
    grade: int | None = Field(None, ge=1, le=7)
    min: int = Field(ge=0, le=100)
    max: int = Field(ge=0, le=100)


def terms_json(db, code=None):
    rules = defaultdict(list)
    for r in rows(db, "SELECT * FROM credit_rules ORDER BY department_id IS NOT NULL, department_id, grade NULLS FIRST"):
        rules[r["term_code"]].append({"departmentId": r["department_id"], "grade": r["grade"], "min": r["min_credits"], "max": r["max_credits"]})
    return [{"code": t["code"], "name": t["name"], "archiveAt": iso(t["archive_at"]), "archivedAt": iso(t["archived_at"]),
             "creditRules": rules[t["code"]]}
            for t in rows(db, "SELECT * FROM terms WHERE code=COALESCE(%s, code) ORDER BY code DESC", code)]


@router.get("/terms", tags=["學期設定"])
def list_terms(user: Admin, db: Db):
    return {"items": terms_json(db)}


@router.put("/terms/{term}", tags=["學期設定"])
def save_term(term: str, body: Term, user: Admin, db: Db):
    if not re.fullmatch(r"\d{3}[12]", term):
        raise invalid("學期代碼必須是 4 碼，例如 1152", "term")
    with tx(db):
        if one(db, "SELECT 1 FROM terms WHERE code=%s AND archived_at IS NOT NULL", term):
            open_term(db, term)
        db.execute("""INSERT INTO terms(code,name,archive_at) VALUES (%s,%s,%s)
            ON CONFLICT(code) DO UPDATE SET name=excluded.name, archive_at=excluded.archive_at""",
                   (term, body.name, body.archive_at and to_db(body.archive_at)))
        audit(db, user["id"], "TERM_UPDATE", term=term)
    return terms_json(db, term)[0]


@router.put("/terms/{term}/credit-rules", tags=["學期設定"])
def save_credit_rules(term: str, body: Annotated[list[CreditRule], Field(max_length=500)], user: Admin, db: Db):
    with tx(db):
        open_term(db, term)
        db.execute("DELETE FROM credit_rules WHERE term_code=%s", (term,))
        for r in body:
            if r.max < r.min:
                raise invalid("學分上限不能小於下限", "max")
            if r.department_id is not None:
                department_name(db, r.department_id)
            try:
                db.execute("INSERT INTO credit_rules(term_code,department_id,grade,min_credits,max_credits) VALUES (%s,%s,%s,%s,%s)",
                           (term, r.department_id, r.grade, r.min, r.max))
            except psycopg.IntegrityError:
                raise invalid("相同系所和年級的規則重複")
        audit(db, user["id"], "CREDIT_RULES_UPDATE", term=term, count=len(body))
    return terms_json(db, term)[0]


@router.post("/terms/{term}/archive", tags=["學期設定"])
def retry_archive(term: str, user: Admin, db: Db):
    archive_term(db, term, user["id"])
    return terms_json(db, term)[0]
