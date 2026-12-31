"""建立資料庫並匯入課程 CSV。重複執行只會更新，不會產生重複資料。
用法：python -m app.import_courses             匯入 data/courses_*.csv
      （資料庫位置由 DATABASE_URL 指定，不存在會自動建立）
      python -m app.import_courses 檔案.csv 1152
"""
import csv
import glob
import os
import re
import sys

import psycopg
from psycopg.types.json import Jsonb

from .db import connect, create_database, create_schema, many, one, rows, tx, value

# 沒有公開名額時的假設值 = 115 學年度備註中真實上限的中位數（大學部 59 筆、研究所 3 筆）
ASSUMED_UNDERGRAD, ASSUMED_GRADUATE = 55, 16
REQUIRED = {"課程全碼", "課程名稱", "學分", "課別", "系所", "學制", "年級", "班級", "上課時間", "上課週次"}


def numbers(text):
    """'1-4,6' → [1, 2, 3, 4, 6]"""
    out = []
    for part in text.replace("~", "-").split(","):
        a, _, b = part.partition("-")
        out += range(int(a), int(b or a) + 1)
    return out


def parse_slots(text):
    slots = set()
    for part in text.split(";"):
        day = "一二三四五六日".find(part[:1]) + 1
        periods = numbers(part[1:])
        if not part or day == 0 or not all(1 <= p <= 14 for p in periods):
            raise ValueError(f"上課時間格式錯誤：{part}")
        slots |= {(day, p) for p in periods}
    return slots


def parse_weeks(text):
    m = re.fullmatch(r"[全第]([\d,~-]+)週", text)
    if not m:
        raise ValueError(f"上課週次格式錯誤：{text}")
    weeks = range(1, int(m[1]) + 1) if text[0] == "全" else numbers(m[1])
    return sum(1 << (w - 1) for w in set(weeks))


def get_id(db, table, name):
    return (value(db, f"SELECT id FROM {table} WHERE name=%s", name)
            or value(db, f"INSERT INTO {table}(name) VALUES (%s) RETURNING id", name))


def import_row(db, term, r, source="REMARK"):
    """新增或更新一個班次，回傳 True 代表新增。呼叫端負責交易（tx）。"""
    code = r["課程全碼"].strip()
    if not re.fullmatch(r"[0-9A-Z]{14}", code):
        raise ValueError(f"課程全碼必須是 14 碼：{code}")
    if not r["課程名稱"].strip():
        raise ValueError("課程名稱空白")
    slots, mask, credits = parse_slots(r["上課時間"]), parse_weeks(r["上課週次"]), r["學分"].strip()
    if not credits.isdigit():
        raise ValueError(f"學分不是數字：{credits}")
    credits = int(credits)
    enrolled = int(r["已選人數"]) if r.get("已選人數") else None
    old = one(db, "SELECT * FROM offerings WHERE term_code=%s AND full_code=%s AND deleted_at IS NULL", term, code)
    if r.get("名額上限"):
        capacity = int(r["名額上限"])
    elif old and old["capacity_source"] == "ADMIN":        # 不覆蓋管理者輸入的名額
        capacity, source = old["capacity"], "ADMIN"
    else:
        base = ASSUMED_GRADUATE if re.search("碩士|博士", r["學制"]) else ASSUMED_UNDERGRAD
        capacity, source = max(base, enrolled or 0), "ASSUMED"

    course = one(db, "SELECT * FROM courses WHERE code=%s", code[:11])
    info = (r["課程名稱"].strip(), r.get("英文名稱") or None, credits, r.get("課程摘要") or None)
    if course is None:
        course_id = value(db, """INSERT INTO courses(name_zh,name_en,credits,summary,code)
            VALUES (%s,%s,%s,%s,%s) RETURNING id""", *info, code[:11])
    else:
        course_id = course["id"]
        db.execute("UPDATE courses SET name_zh=%s,name_en=%s,credits=%s,summary=%s WHERE id=%s", info + (course_id,))
        if (course["name_zh"], course["credits"]) != (info[0], credits):   # 科目改名或改學分，其他班次也算異動
            db.execute("""UPDATE offerings SET version=version+1 WHERE course_id=%s AND deleted_at IS NULL
                AND id<>%s AND term_code IN (SELECT code FROM terms WHERE archived_at IS NULL)""",
                       (course_id, old["id"] if old else 0))

    teachers = [get_id(db, "teachers", n) for n in dict.fromkeys(x.strip() for x in r.get("教師", "").split(",")) if n]
    val = {"course_id": course_id, "category": r["課別"], "department_id": get_id(db, "departments", r["系所"]),
               "program": r["學制"], "grade": int(r["年級"]), "class_name": r["班級"], "classroom": r.get("教室") or None,
               "week_text": r["上課週次"], "week_mask": mask, "capacity": capacity, "capacity_source": source,
               "enrolled": enrolled, "seats_as_of": r.get("資料時間") or "未提供", "remark": r.get("備註") or None}
    if old is None:
        val.update(term_code=term, full_code=code)
        oid = value(db, f"INSERT INTO offerings({','.join(val)}) VALUES ({','.join(['%s'] * len(val))}) RETURNING id",
                    *val.values())
    else:
        oid = old["id"]
        old_slots = {(x["weekday"], x["period"]) for x in rows(db, "SELECT * FROM offering_slots WHERE offering_id=%s", oid)}
        old_teachers = [x["teacher_id"] for x in rows(
            db, "SELECT teacher_id FROM offering_teachers WHERE offering_id=%s ORDER BY position", oid)]
        changed = (old_slots != slots or old_teachers != teachers
                   or (course["name_zh"], course["credits"]) != (info[0], credits)
                   or any(old[k] != val[k] for k in ("classroom", "week_mask"))
                   or (old["capacity"] != capacity and "ASSUMED" not in (source, old["capacity_source"])))
        val["version"] = old["version"] + changed
        db.execute(f"UPDATE offerings SET {','.join(k + '=%s' for k in val)} WHERE id=%s", (*val.values(), oid))
        db.execute("DELETE FROM offering_slots WHERE offering_id=%s", (oid,))
        db.execute("DELETE FROM offering_teachers WHERE offering_id=%s", (oid,))
    many(db, "INSERT INTO offering_slots VALUES (%s,%s,%s)", [(oid, d, p) for d, p in sorted(slots)])
    many(db, "INSERT INTO offering_teachers VALUES (%s,%s,%s)", [(oid, t, i) for i, t in enumerate(teachers, 1)])
    return old is None


def check_header(fields):
    missing = REQUIRED - set(fields or [])
    if missing:
        raise ValueError(f"缺少欄位：{'、'.join(sorted(missing))}")


def ensure_term(db, term):
    name = f"{term[:3]} 學年度{'上' if term[3] == '1' else '下'}學期"
    db.execute("INSERT INTO terms(code,name) VALUES (%s,%s) ON CONFLICT(code) DO NOTHING", (term, name))
    if value(db, "SELECT archived_at FROM terms WHERE code=%s", term):
        raise ValueError(f"{term} 已封存，不能匯入")


def import_rows(db, term, rows, job_id):
    """逐筆匯入並更新 import_jobs。每筆是獨立交易：單筆失敗不影響其他筆，也不會長時間擋住其他寫入。"""
    created = updated = 0
    errors = []
    for n, r in enumerate(rows, 2):                         # 第 1 列是標題
        try:
            with tx(db):
                is_new = import_row(db, term, {k: v or "" for k, v in r.items() if k})
            created, updated = created + is_new, updated + (not is_new)
        except (ValueError, KeyError, psycopg.IntegrityError, psycopg.DataError) as e:
            errors.append({"row": n, "reason": str(e)})
        if n % 100 == 0:
            db.execute("UPDATE import_jobs SET created_count=%s,updated_count=%s,failed_count=%s WHERE id=%s",
                       (created, updated, len(errors), job_id))
    db.execute("""UPDATE import_jobs SET status='DONE',created_count=%s,updated_count=%s,failed_count=%s,errors=%s,
                  finished_at=now() WHERE id=%s""",
               (created, updated, len(errors), Jsonb(errors), job_id))
    return created, updated, errors


def import_file(db, path, term):
    with open(path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        try:
            check_header(reader.fieldnames)
            ensure_term(db, term)
        except ValueError as e:
            raise SystemExit(f"{path}：{e}，未匯入")
        rows = list(reader)
    job = value(db, "INSERT INTO import_jobs(term_code,file_name) VALUES (%s,%s) RETURNING id", term, os.path.basename(path))
    created, updated, errors = import_rows(db, term, rows, job)
    print(f"{term}：新增 {created}、更新 {updated}、失敗 {len(errors)}")
    for e in errors[:10]:
        print(f"  第 {e['row']} 列：{e['reason']}")


if __name__ == "__main__":
    try:
        create_database()
        db = connect()
    except psycopg.OperationalError as e:
        sys.exit(f"連不上 PostgreSQL，請確認服務已啟動，且 .env 的 DATABASE_URL 正確：\n{e}")
    create_schema(db)
    if len(sys.argv) == 3:
        import_file(db, sys.argv[1], sys.argv[2])
    else:
        for path in sorted(glob.glob("data/courses_*.csv")):
            import_file(db, path, re.search(r"_(\d{4})\.csv$", path)[1])
    db.close()