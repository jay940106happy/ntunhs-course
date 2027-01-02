"""課程查詢。"""
from collections import defaultdict
from typing import Annotated

from fastapi import APIRouter, Query
from psycopg import sql

from .core import Db, Page, User, iso, like, not_found, one, rows

router = APIRouter(tags=["課程查詢"])

SELECT = """SELECT o.*, c.code AS course_code, c.name_zh, c.name_en, c.credits, c.summary, d.name AS department"""
FROM = "FROM offerings o JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=o.department_id"


def group_slots(pairs):
    days = defaultdict(list)
    for day, period in sorted(pairs):
        days[day].append(period)
    return [{"weekday": d, "periods": p} for d, p in days.items()]


def to_json(db, found, detail=False):
    """把班次轉成 API 格式，時段與教師一次查完，避免逐筆查詢。"""
    ids = [o["id"] for o in found]
    slots, teachers = defaultdict(list), defaultdict(list)
    for s in rows(db, "SELECT * FROM offering_slots WHERE offering_id = ANY(%s)", ids):
        slots[s["offering_id"]].append((s["weekday"], s["period"]))
    for t in rows(db, """SELECT ot.offering_id, t.* FROM offering_teachers ot JOIN teachers t ON t.id=ot.teacher_id
                          WHERE ot.offering_id = ANY(%s) ORDER BY ot.position""", ids):
        teachers[t["offering_id"]].append(t)
    out = []
    for o in found:
        item = {
            "id": o["id"], "term": o["term_code"], "fullCode": o["full_code"], "nameZh": o["name_zh"], "nameEn": o["name_en"],
            "credits": o["credits"], "category": o["category"], "departmentId": o["department_id"],
            "department": o["department"], "program": o["program"], "grade": o["grade"], "weekMask": o["week_mask"], "className": o["class_name"],
            "teachers": [t["name"] for t in teachers[o["id"]]], "classroom": o["classroom"], "weekText": o["week_text"],
            "slots": group_slots(slots[o["id"]]), "capacity": o["capacity"], "capacitySource": o["capacity_source"],
            "enrolled": o["enrolled"], "isFull": o["enrolled"] is not None and o["enrolled"] >= o["capacity"],
            "seatsAsOf": o["seats_as_of"], "remark": o["remark"]}
        if detail:
            item["summary"] = o["summary"]
            item["teacherDetails"] = [{"id": t["id"], "name": t["name"], "title": t["title"], "email": t["email"]}
                                      for t in teachers[o["id"]]]
        out.append(item)
    return out


def get_offering(db, offering_id):
    o = one(db, f"{SELECT} {FROM} WHERE o.id=%s AND o.deleted_at IS NULL", offering_id)
    if not o:
        raise not_found("課程")
    return o


@router.get("/meta")
def meta(user: User, db: Db):
    def values(column):
        query = sql.SQL("SELECT DISTINCT {} FROM offerings WHERE deleted_at IS NULL ORDER BY 1").format(sql.Identifier(column))
        return [r[column] for r in rows(db, query)]
    return {
        "terms": [{"code": t["code"], "name": t["name"], "archiveAt": iso(t["archive_at"]), "archived": bool(t["archived_at"])}
                  for t in rows(db, "SELECT * FROM terms ORDER BY code DESC")],
        "departments": [dict(d) for d in rows(db, "SELECT id, name FROM departments ORDER BY id")],
        "programs": values("program"), "categories": values("category"),
        "grades": values("grade"), "classes": values("class_name"),
        "classrooms": [r["classroom"] for r in rows(db, "SELECT DISTINCT classroom FROM offerings WHERE classroom IS NOT NULL AND deleted_at IS NULL ORDER BY classroom")],
        "periods": [{"period": p["period"], "start": p["start_time"], "end": p["end_time"]}
                    for p in rows(db, "SELECT * FROM periods ORDER BY period")]}


@router.get("/teachers")
def teachers(user: User, db: Db, term: str):
    return {"items": [dict(t) for t in rows(db, """SELECT DISTINCT t.id, t.name FROM teachers t
        JOIN offering_teachers ot ON ot.teacher_id=t.id JOIN offerings o ON o.id=ot.offering_id
        WHERE o.term_code=%s AND o.deleted_at IS NULL ORDER BY t.name""", term)]}


@router.get("/offerings")
def search(user: User, db: Db, page: Page, term: str,
           department_id: Annotated[int | None, Query(alias="departmentId")] = None,
           program: str | None = None, division: str | None = None, degree: str | None = None,
           grade: int | None = None, category: str | None = None,
           class_name: Annotated[str | None, Query(alias="className", max_length=80)] = None,
           classroom: str | None = None, seats: str | None = None,
           teacher_id: Annotated[int | None, Query(alias="teacherId")] = None,
           weekday: Annotated[int | None, Query(ge=1, le=7)] = None,
           period: Annotated[int | None, Query(ge=1, le=14)] = None,
           keyword: Annotated[str | None, Query(max_length=100)] = None):
    where, args = ["o.term_code=%s", "o.deleted_at IS NULL"], [term]
    exact = (("o.department_id=%s", department_id), ("o.program=%s", program),
             ("o.grade=%s", grade), ("o.category=%s", category))
    for condition, value in exact:
        if value not in (None, ""):
            where.append(condition)
            args.append(value)
    partial = (("o.program ILIKE %s", division), ("o.program ILIKE %s", degree),
               ("o.class_name ILIKE %s", class_name), ("o.classroom ILIKE %s", classroom))
    for condition, value in partial:
        if value and value.strip():
            where.append(condition)
            args.append(like(value.strip()))
    if seats == "available":
        where.append("o.enrolled IS NOT NULL AND o.enrolled < o.capacity")
    elif seats == "full":
        where.append("o.enrolled IS NOT NULL AND o.enrolled >= o.capacity")
    if teacher_id is not None:
        where.append("EXISTS (SELECT 1 FROM offering_teachers x WHERE x.offering_id=o.id AND x.teacher_id=%s)")
        args.append(teacher_id)
    if weekday or period:                       # 星期與節次要符合同一個時段
        where.append("""EXISTS (SELECT 1 FROM offering_slots s WHERE s.offering_id=o.id
            AND (%s::int IS NULL OR s.weekday=%s) AND (%s::int IS NULL OR s.period=%s))""")
        args += [weekday, weekday, period, period]
    if keyword and keyword.strip():
        where.append("""(c.name_zh ILIKE %s ESCAPE '\\' OR c.name_en ILIKE %s ESCAPE '\\' OR o.full_code ILIKE %s ESCAPE '\\'
            OR EXISTS (SELECT 1 FROM offering_teachers x JOIN teachers t ON t.id=x.teacher_id
                       WHERE x.offering_id=o.id AND t.name ILIKE %s ESCAPE '\\'))""")
        args += [like(keyword.strip())] * 4
    found, total = page.run(db, SELECT, f"{FROM} WHERE {' AND '.join(where)}", "o.full_code", args)
    return page.result(to_json(db, found), total)


@router.get("/offerings/{offering_id}")
def offering(offering_id: int, user: User, db: Db):
    return to_json(db, [get_offering(db, offering_id)], detail=True)[0]
