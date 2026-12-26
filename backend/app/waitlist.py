"""學生候補清單 API。候補僅供系統通知，不代表正式選課順位。"""
from fastapi import APIRouter
from pydantic import Field

from .core import ApiError, Body, Db, Student, rows, one, tx
from .courses import get_offering

router = APIRouter(tags=["候補"])


class WaitlistPreferences(Body):
    in_app: bool = True
    email: bool = False


def waitlist_state(db, offering_id: int, student_id: int):
    count = db.execute(
        "SELECT count(*) AS n FROM offering_waitlist WHERE offering_id=%s",
        (offering_id,),
    ).fetchone()["n"]
    entry = one(db, "SELECT id FROM offering_waitlist WHERE offering_id=%s AND student_id=%s",
                offering_id, student_id)
    position = None
    if entry:
        position = one(db, "SELECT count(*) AS n FROM offering_waitlist WHERE offering_id=%s AND id<=%s",
                       offering_id, entry["id"])["n"]
    return {"position": position, "count": count}


@router.get("/offerings/{offering_id}/waitlist")
def get_waitlist(offering_id: int, user: Student, db: Db):
    get_offering(db, offering_id)
    return waitlist_state(db, offering_id, user["id"])


@router.post("/offerings/{offering_id}/waitlist")
def join_waitlist(offering_id: int, body: WaitlistPreferences, user: Student, db: Db):
    if not body.in_app and not body.email:
        raise ApiError(400, "NOTIFICATION_REQUIRED", "請至少選擇一種通知方式", "選擇站內通知或 Email")
    with tx(db):
        offering = get_offering(db, offering_id)
        if offering["enrolled"] is None or offering["enrolled"] < offering["capacity"]:
            raise ApiError(409, "COURSE_NOT_FULL", "課程目前尚未額滿", "請直接加入預選清單")
        db.execute("""INSERT INTO offering_waitlist(offering_id,student_id,in_app,email)
            VALUES (%s,%s,%s,%s)
            ON CONFLICT (offering_id,student_id) DO UPDATE
            SET in_app=EXCLUDED.in_app,email=EXCLUDED.email""",
            (offering_id, user["id"], body.in_app, body.email))
    return waitlist_state(db, offering_id, user["id"])


@router.delete("/offerings/{offering_id}/waitlist")
def leave_waitlist(offering_id: int, user: Student, db: Db):
    get_offering(db, offering_id)
    with tx(db):
        db.execute("DELETE FROM offering_waitlist WHERE offering_id=%s AND student_id=%s",
                   (offering_id, user["id"]))
    return waitlist_state(db, offering_id, user["id"])
