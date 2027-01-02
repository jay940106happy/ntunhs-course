"""以真實 PostgreSQL 執行的 API 整合測試。

設定 TEST_DATABASE_URL 指向任一可建立資料庫的 PostgreSQL 才會執行；
測試會建立一個暫時資料庫，結束後刪除，不會動到既有資料。
"""
import os
import secrets
import unittest
import uuid

import psycopg
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import make_conninfo
from psycopg_pool import ConnectionPool

from app import core, main
from app import db as database
from app.account import hasher
from app.import_courses import import_file

SERVER = os.environ.get("TEST_DATABASE_URL")
TERM = "1151"


@unittest.skipUnless(SERVER, "未設定 TEST_DATABASE_URL")
class ApiIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.name = f"test_{uuid.uuid4().hex}"
        with psycopg.connect(SERVER, autocommit=True) as db:
            db.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0 ENCODING 'UTF8'").format(sql.Identifier(cls.name)))
        cls.saved = (database.DSN, core.pool, main.pool, os.environ.get("COOKIE_SECURE"))
        database.DSN = make_conninfo(SERVER, dbname=cls.name)
        core.pool = main.pool = ConnectionPool(database.DSN, kwargs=database.OPTIONS, open=False)
        os.environ["COOKIE_SECURE"] = "0"
        cls.password = secrets.token_urlsafe(12) + "a1"
        cls.db = database.connect()
        database.create_schema(cls.db)
        import_file(cls.db, database.ROOT / "data" / f"courses_{TERM}.csv", TERM)
        cls.db.execute("""INSERT INTO users(login_id,password_hash,role,name,email)
            VALUES ('admin1',%s,'ADMIN','管理員','admin@example.org')""", (hasher.hash(cls.password),))
        cls.client = TestClient(main.app)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        cls.db.close()
        database.DSN, core.pool, main.pool, secure = cls.saved
        os.environ.pop("COOKIE_SECURE") if secure is None else os.environ.update(COOKIE_SECURE=secure)
        with psycopg.connect(SERVER, autocommit=True) as db:
            db.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(cls.name)))

    def call(self, method, path, status=200, **kwargs):
        response = self.client.request(method, f"/api{path}", **kwargs)
        self.assertEqual(response.status_code, status, f"{method} {path}: {response.text}")
        return response.json() if response.content else None

    def login(self, login_id):
        self.client.cookies.clear()
        self.call("POST", "/auth/login", json={"loginId": login_id, "password": self.password})

    def test_admin_then_student_workflow(self):
        self.call("GET", "/docs", 404)
        self.call("GET", "/me", 401)
        self.login("admin1")
        department = self.call("GET", "/meta")["departments"][0]["id"]
        student = {"loginId": "s001", "name": "測試生", "role": "STUDENT", "email": "s@example.org",
                   "departmentId": department, "grade": 1}
        uid = self.call("POST", "/admin/users", 201, json=student)["id"]
        self.call("PATCH", f"/admin/users/{uid}", json={"name": "測試生二", "grade": 2})
        found = self.call("GET", "/admin/users", params={"keyword": "s001", "role": "STUDENT", "status": "ACTIVE"})
        self.assertEqual([(u["name"], u["grade"]) for u in found["items"]], [("測試生二", 2)])
        self.assertEqual(self.call("GET", "/admin/users", params={"keyword": "' OR 1=1 --"})["total"], 0)

        offering = {"term": TERM, "fullCode": "99999999999999", "nameZh": "整合測試課", "credits": 2, "category": "選修",
                    "departmentId": department, "program": "日間部", "grade": 1, "className": "測試班",
                    "teacherNames": ["王老師"], "slots": [{"weekday": 6, "periods": [1, 2]}], "capacity": 30, "enrolled": 0}
        oid = self.call("POST", "/admin/offerings", 201, json=offering)["id"]
        self.assertEqual(self.call("PUT", f"/admin/offerings/{oid}", json={**offering, "capacity": 40})["capacity"], 40)

        self.db.execute("UPDATE users SET password_hash=%s WHERE id=%s", (hasher.hash(self.password), uid))
        self.login("s001")
        self.call("GET", "/admin/users", 403)
        search = {"term": TERM, "departmentId": department, "program": "日間部", "grade": 1, "category": "選修",
                  "className": "測試", "seats": "available", "weekday": 6, "period": 1, "keyword": "整合"}
        self.assertEqual([o["id"] for o in self.call("GET", "/offerings", params=search)["items"]], [oid])
        self.assertEqual(self.call("GET", "/offerings", params={"term": TERM, "keyword": "'; DROP TABLE users"})["total"], 0)

        item = self.call("POST", f"/preselections/{TERM}/items", 201, json={"offeringId": oid})["items"][0]
        self.call("POST", f"/preselections/{TERM}/items", 409, json={"offeringId": oid})
        simulation = self.call("POST", "/simulations", 201, json={
            "term": TERM, "seed": 1, "items": [{"itemId": item["itemId"], "seats": 5, "applicants": 3}]})
        self.assertEqual(simulation["summary"]["admitted"], 1)
        self.assertEqual(self.call("GET", "/simulations", params={"term": TERM})["total"], 1)
        self.assertEqual(self.call("GET", f"/simulations/{simulation['id']}")["seed"], 1)
        self.call("GET", "/me/notifications")
