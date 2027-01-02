"""預選清單與模擬選課（學生）。"""
import hashlib
import secrets
from collections import defaultdict
from typing import Annotated

from fastapi import APIRouter
from psycopg import sql
from psycopg.types.json import Jsonb
from pydantic import Field

from .core import (
    ApiError,
    Body,
    Db,
    Page,
    Student,
    iso,
    many,
    not_found,
    one,
    rows,
    tx,
    value,
)
from .courses import FROM, SELECT, get_offering, to_json

router = APIRouter()
MAX_SEED = 2**53 - 1                    # JavaScript 能精確表示的最大整數

BLOCKS = {
    "TERM_ARCHIVED": ("這個學期已封存，只能查看", "請切換到目前的學期"),
    "LIST_EMPTY": ("請先建立預選清單", "到「課程查詢」加入至少一門課"),
    "UNCONFIRMED_CHANGE": ("清單中有課程異動尚未確認", "請查看標示「異動待確認」的課程並確認"),
    "HAS_CONFLICT": ("清單中有課程衝堂", "請移除其中一門衝堂的課程"),
    "CREDIT_LIMIT_EXCEEDED": ("學分超過上限", "請移除部分課程"),
}


def blocked(code):
    return ApiError(409, code, *BLOCKS[code])


# ---------- 清單 ----------

def get_term(db, code):
    term = one(db, "SELECT * FROM terms WHERE code=%s", code)
    if not term:
        raise not_found("學期")
    return term


def open_term(db, code):
    if get_term(db, code)["archived_at"]:
        raise blocked("TERM_ARCHIVED")


def list_id(db, user, term):
    found = one(db, "SELECT id FROM preselection_lists WHERE student_id=%s AND term_code=%s", user["id"], term)
    return found and found["id"]


def credit_rule(db, user, term):
    """多條規則符合時，指定系所的優先，其次是指定年級的。"""
    return one(db, """SELECT * FROM credit_rules WHERE term_code=%s AND (department_id IS NULL OR department_id=%s)
        AND (grade IS NULL OR grade=%s) ORDER BY department_id IS NULL, grade IS NULL LIMIT 1""",
               term, user["department_id"], user["grade"])


CLASHES = sql.SQL("""SELECT a.id AS a, b.id AS b, s.weekday, s.period FROM {left}
    JOIN offering_slots s ON s.offering_id=a.id
    JOIN offering_slots t ON t.weekday=s.weekday AND t.period=s.period
    JOIN offerings b ON b.id=t.offering_id AND b.id<>a.id AND (a.week_mask & b.week_mask)<>0
    JOIN preselection_items j ON j.offering_id=b.id AND j.list_id=%s
    WHERE {where} ORDER BY s.weekday, s.period""")


def conflicts(db, lid, offering_id=None):
    """清單內的衝堂配對。指定 offering_id 時，改為檢查「準備加入的課」與清單的衝堂。"""
    left = "offerings a" if offering_id else "preselection_items i JOIN offerings a ON a.id=i.offering_id"
    where, args = ("a.id=%s", [offering_id]) if offering_id else ("i.list_id=%s", [lid])
    out = defaultdict(lambda: defaultdict(list))
    query = CLASHES.format(left=sql.SQL(left), where=sql.SQL(where))
    for r in rows(db, query, lid, *args):
        out[r["a"]][r["b"]].append((r["weekday"], r["period"]))
    return out


def conflict_json(names, pairs):
    out = []
    for oid, slots in pairs.items():
        for day in sorted({d for d, _ in slots}):
            out.append({"offeringId": oid, "name": names[oid], "weekday": day, "periods": [p for d, p in slots if d == day]})
    return out


def build(db, user, term_code):
    term, lid = get_term(db, term_code), list_id(db, user, term_code)
    found = rows(db, f"""{SELECT}, i.id AS item_id, i.priority, i.confirmed_version {FROM}
        JOIN preselection_items i ON i.offering_id=o.id WHERE i.list_id=%s ORDER BY i.priority""", lid)
    clash = conflicts(db, lid) if found else {}
    names = {o["id"]: o["name_zh"] for o in found}
    items = [{"itemId": o["item_id"], "priority": o["priority"], "offering": j,
              "conflictsWith": conflict_json(names, clash[o["id"]]) if o["id"] in clash else [],
              "needsConfirm": o["confirmed_version"] < o["version"]} for o, j in zip(found, to_json(db, found))]
    rule, total = credit_rule(db, user, term_code), sum(o["credits"] for o in found)
    status = ("NO_RULE" if not rule else "ABOVE_MAX" if total > rule["max_credits"]
              else "BELOW_MIN" if total < rule["min_credits"] else "OK")
    reasons = [code for code, bad in (
        ("TERM_ARCHIVED", term["archived_at"]), ("LIST_EMPTY", not items),
        ("UNCONFIRMED_CHANGE", any(i["needsConfirm"] for i in items)), ("HAS_CONFLICT", bool(clash)),
        ("CREDIT_LIMIT_EXCEEDED", status == "ABOVE_MAX")) if bad]
    return {"term": term_code, "readOnly": bool(term["archived_at"]), "items": items,
            "credits": {"total": total, "min": rule and rule["min_credits"], "max": rule and rule["max_credits"], "status": status},
            "canSimulate": not reasons,
            "blockReasons": [{"code": c, "message": BLOCKS[c][0], "suggestion": BLOCKS[c][1]} for c in reasons]}


def renumber(db, lid):
    ids = [r["id"] for r in rows(db, "SELECT id FROM preselection_items WHERE list_id=%s ORDER BY priority, id", lid)]
    save_order(db, lid, ids)


def save_order(db, lid, ids):
    many(db, "UPDATE preselection_items SET priority=%s WHERE id=%s", [(n, i) for n, i in enumerate(ids, 1)])
    db.execute("UPDATE preselection_lists SET updated_at=now() WHERE id=%s", (lid,))


def get_item(db, user, term, item_id):
    item = one(db, """SELECT i.* FROM preselection_items i JOIN preselection_lists l ON l.id=i.list_id
        WHERE i.id=%s AND l.student_id=%s AND l.term_code=%s""", item_id, user["id"], term)
    if not item:
        raise not_found("預選課程")
    return item


class AddItem(Body):
    offering_id: int
    confirm_full: bool = False


class Order(Body):
    item_ids: list[int] = Field(max_length=200)


@router.get("/preselections/{term}", tags=["預選清單"])
def get_list(term: str, user: Student, db: Db):
    return build(db, user, term)


@router.post("/preselections/{term}/items", tags=["預選清單"], status_code=201)
def add_item(term: str, body: AddItem, user: Student, db: Db):
    with tx(db):
        open_term(db, term)
        o = get_offering(db, body.offering_id)
        if o["term_code"] != term:
            raise not_found("這個學期的課程")
        db.execute("INSERT INTO preselection_lists(student_id,term_code) VALUES (%s,%s) ON CONFLICT DO NOTHING", (user["id"], term))
        lid = list_id(db, user, term)
        current = rows(db, f"SELECT o.id, c.name_zh, c.credits {FROM} JOIN preselection_items i ON i.offering_id=o.id WHERE i.list_id=%s", lid)
        if o["id"] in {c["id"] for c in current}:
            raise ApiError(409, "ALREADY_ADDED", f"「{o['name_zh']}」已在預選清單中", "請到預選清單查看")
        clash = conflicts(db, lid, o["id"])[o["id"]]
        if clash:
            detail = conflict_json({c["id"]: c["name_zh"] for c in current}, clash)
            names = "、".join(dict.fromkeys(f"「{c['name']}」" for c in detail))
            raise ApiError(409, "TIME_CONFLICT", f"與預選清單中的{names}衝堂", "請先移除衝堂課程，或改選其他班次", {"conflicts": detail})
        rule, total = credit_rule(db, user, term), sum(c["credits"] for c in current) + o["credits"]
        if rule and total > rule["max_credits"]:
            raise ApiError(409, "CREDIT_LIMIT_EXCEEDED", f"加入後共 {total} 學分，超過上限 {rule['max_credits']} 學分",
                           "請先移除其他課程", {"total": total, "max": rule["max_credits"]})
        if not body.confirm_full and o["enrolled"] is not None and o["enrolled"] >= o["capacity"]:
            raise ApiError(409, "COURSE_FULL", f"「{o['name_zh']}」已額滿（{o['enrolled']}/{o['capacity']}）",
                           "仍可加入清單供模擬，確認後請再送出一次", {"capacitySource": o["capacity_source"]})
        db.execute("INSERT INTO preselection_items(list_id,offering_id,priority,confirmed_version) VALUES (%s,%s,%s,%s)",
                   (lid, o["id"], len(current) + 1, o["version"]))
        renumber(db, lid)
    return build(db, user, term)


@router.delete("/preselections/{term}/items/{item_id}", tags=["預選清單"])
def remove_item(term: str, item_id: int, user: Student, db: Db):
    with tx(db):
        open_term(db, term)
        item = get_item(db, user, term, item_id)
        db.execute("DELETE FROM preselection_items WHERE id=%s", (item_id,))
        renumber(db, item["list_id"])
    return build(db, user, term)


@router.put("/preselections/{term}/order", tags=["預選清單"])
def set_order(term: str, body: Order, user: Student, db: Db):
    with tx(db):
        open_term(db, term)
        lid = list_id(db, user, term)
        if sorted(body.item_ids) != [r["id"] for r in rows(db, "SELECT id FROM preselection_items WHERE list_id=%s ORDER BY id", lid)]:
            raise ApiError(409, "LIST_CHANGED", "清單內容已變動，志願序未儲存", "請重新整理頁面後再調整")
        save_order(db, lid, body.item_ids)
    return build(db, user, term)


@router.post("/preselections/{term}/items/{item_id}/confirm", tags=["預選清單"])
def confirm_change(term: str, item_id: int, user: Student, db: Db):
    with tx(db):
        open_term(db, term)
        get_item(db, user, term, item_id)
        db.execute("""UPDATE preselection_items SET confirmed_version=(SELECT version FROM offerings WHERE id=offering_id)
                      WHERE id=%s""", (item_id,))
    return build(db, user, term)


# ---------- 模擬 ----------

def draw(seed, full_code, applicants):
    """本人在 N 位申請者中的順位（1 到 N）。只需要本人的順位，機率等同把 N 人全部隨機排序。"""
    return int(hashlib.sha256(f"{seed}:{full_code}".encode()).hexdigest(), 16) % applicants + 1


def judge(rank, seats, waitlist):
    return "ADMITTED" if rank <= seats else "WAITLISTED" if rank <= seats + waitlist else "REJECTED"


class SimItem(Body):
    item_id: int
    seats: int = Field(ge=0, le=100000)
    applicants: int = Field(ge=1, le=100000)
    waitlist_seats: int = Field(0, ge=0, le=100000)


class Simulate(Body):
    term: str
    seed: Annotated[int, Field(ge=0, le=MAX_SEED)] | None = None
    items: list[SimItem] = Field(max_length=200)


def sim_json(db, sim):
    items = []
    for r in rows(db, "SELECT * FROM simulation_items WHERE simulation_id=%s ORDER BY priority", sim["id"]):
        rank, seats, wait = r["rank"], r["seats"], r["waitlist_seats"]
        reason = f"抽到第 {rank} 順位，" + {
            "ADMITTED": f"在名額 {seats} 以內",
            "WAITLISTED": f"超過名額 {seats}，列為備取第 {rank - seats} 位",
            "REJECTED": f"超過名額 {seats}" + (f" 與備取 {wait}" if wait else "")}[r["result"]]
        items.append({"offeringId": r["offering_id"], "offeringVersion": r["offering_version"], "priority": r["priority"],
                      "offering": r["snapshot"], "seats": seats, "applicants": r["applicants"], "waitlistSeats": wait,
                      "probability": round(min(1, seats / r["applicants"]), 4), "rank": rank, "result": r["result"],
                      "waitlistPosition": rank - seats if r["result"] == "WAITLISTED" else None, "reason": reason})
    count = {k: sum(i["result"] == k for i in items) for k in ("ADMITTED", "WAITLISTED", "REJECTED")}
    tips = []
    if count["REJECTED"]:
        tips.append("建議為落選的課程準備同類型的替代課程，再重新模擬。")
    if count["WAITLISTED"]:
        tips.append("備取課程可留意加退選階段釋出的名額。")
    if any(i["probability"] < 0.5 for i in items):
        tips.append("部分課程的預估中選機率低於 50%，建議預先安排備案。")
    return {"id": sim["id"], "term": sim["term_code"], "seed": sim["seed"], "createdAt": iso(sim["created_at"]),
            "summary": {"admitted": count["ADMITTED"], "waitlisted": count["WAITLISTED"], "rejected": count["REJECTED"]},
            "items": items, "suggestions": tips, "notice": "模擬結果僅供規劃參考，正式選課以學校選課系統為準。"}


SIMS = "FROM simulations s JOIN preselection_lists l ON l.id=s.list_id WHERE l.student_id=%s"


def load_sim(db, user, sim_id):
    sim = one(db, f"SELECT s.*, l.term_code {SIMS} AND s.id=%s", user["id"], sim_id)
    if not sim:
        raise not_found("模擬紀錄")
    return sim


@router.post("/simulations", tags=["模擬"], status_code=201)
def simulate(body: Simulate, user: Student, db: Db):
    seed = secrets.randbelow(MAX_SEED + 1) if body.seed is None else body.seed
    with tx(db):
        current = build(db, user, body.term)
        if current["blockReasons"]:
            raise blocked(current["blockReasons"][0]["code"])
        params = {i.item_id: i for i in body.items}
        if len(params) != len(body.items) or set(params) != {i["itemId"] for i in current["items"]}:
            raise ApiError(409, "LIST_CHANGED", "模擬參數與預選清單不一致", "請重新整理頁面，並為清單中的每門課填寫參數")
        lid = list_id(db, user, body.term)
        sim_id = value(db, "INSERT INTO simulations(list_id,seed) VALUES (%s,%s) RETURNING id", lid, seed)
        versions = {r["id"]: r["version"] for r in rows(db, """SELECT o.id, o.version FROM offerings o
            JOIN preselection_items i ON i.offering_id=o.id WHERE i.list_id=%s""", lid)}
        for item in current["items"]:
            p, o = params[item["itemId"]], item["offering"]
            rank = draw(seed, o["fullCode"], p.applicants)
            db.execute("""INSERT INTO simulation_items(simulation_id,offering_id,offering_version,priority,seats,applicants,
                waitlist_seats,rank,result,snapshot) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                       (sim_id, o["id"], versions[o["id"]], item["priority"], p.seats, p.applicants, p.waitlist_seats, rank,
                        judge(rank, p.seats, p.waitlist_seats), Jsonb(o)))
    return sim_json(db, load_sim(db, user, sim_id))


@router.get("/simulations", tags=["模擬"])
def history(user: Student, db: Db, page: Page, term: str):
    found, total = page.run(db, """SELECT s.id, s.seed, s.created_at,
        (SELECT count(*) FROM simulation_items x WHERE x.simulation_id=s.id) AS n,
        (SELECT count(*) FROM simulation_items x WHERE x.simulation_id=s.id AND result='ADMITTED') AS ok""",
                            f"{SIMS} AND l.term_code=%s", "s.id DESC", [user["id"], term])
    return page.result([{"id": s["id"], "seed": s["seed"], "createdAt": iso(s["created_at"]), "courses": s["n"],
                         "admitted": s["ok"]} for s in found], total)


@router.get("/simulations/{simulation_id}", tags=["模擬"])
def get_simulation(simulation_id: int, user: Student, db: Db):
    return sim_json(db, load_sim(db, user, simulation_id))
