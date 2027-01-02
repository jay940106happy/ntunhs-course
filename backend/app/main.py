"""啟動：uvicorn app.main:app --reload　　文件：http://localhost:8000/api/docs"""
import asyncio
import logging
import os
from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from . import account, admin, courses, jobs, preselection, waitlist
from .core import ApiError, pool
from .db import connect, create_schema

log = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app):
    db = connect()                      # 連不上資料庫就直接啟動失敗，不要等到有人使用才發現
    create_schema(db)
    # 上次關閉時沒跑完的匯入不會自動繼續，標成失敗讓管理者重新上傳
    db.execute("""UPDATE import_jobs SET status='FAILED',finished_at=now(),
        errors='[{"row":null,"reason":"系統重新啟動，匯入中斷，請重新上傳"}]' WHERE status='RUNNING'""")
    db.close()
    pool.open()
    task = asyncio.create_task(jobs.loop())
    yield
    task.cancel()
    pool.close()


# 互動式 API 文件會從外部 CDN 載入腳本，只在開發時以 API_DOCS=1 開啟
DOCS = os.environ.get("API_DOCS") == "1"
app = FastAPI(title="北護智慧選課預選模擬系統", version="1.0", lifespan=lifespan, redoc_url=None,
              docs_url="/api/docs" if DOCS else None, openapi_url="/api/openapi.json" if DOCS else None)
for r in (account.router, courses.router, preselection.router, waitlist.router, admin.router):
    app.include_router(r, prefix="/api")

MESSAGES = {"missing": "必填", "extra_forbidden": "不支援的欄位", "string_too_short": "不能空白", "string_too_long": "內容太長",
            "string_pattern_mismatch": "格式不正確", "int_parsing": "必須是整數", "int_type": "必須是整數"}


@app.exception_handler(ApiError)
async def api_error(request: Request, e: ApiError):
    return JSONResponse(e.body, e.status)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, e: RequestValidationError):
    fields = {}
    for x in e.errors():
        name = ".".join(str(p) for p in x["loc"][1:]) or "body"
        limits = x.get("ctx") or {}
        text = MESSAGES.get(x["type"]) or (f"不能小於 {limits['ge']}" if "ge" in limits else
                                          f"不能大於 {limits['le']}" if "le" in limits else "格式不正確")
        fields[name] = text
    first = next(iter(fields.items()))
    return JSONResponse(ApiError(400, "VALIDATION_ERROR", f"欄位格式錯誤：{first[0]} {first[1]}", "請修正後再送出", {"fields": fields}).body, 400)


@app.exception_handler(HTTPException)
async def http_error(request: Request, e: HTTPException):
    text = {404: "找不到這個網址", 405: "不支援這個操作"}.get(e.status_code, "請求無法處理")
    return JSONResponse(ApiError(e.status_code, f"HTTP_{e.status_code}", text, "請確認網址或重新整理頁面").body, e.status_code)


@app.exception_handler(psycopg.DataError)
async def data_error(request: Request, e: psycopg.DataError):
    return JSONResponse(ApiError(400, "VALIDATION_ERROR", "資料包含無法儲存的內容", "請移除特殊字元或過大的數字後再試").body, 400)


@app.exception_handler(Exception)
async def server_error(request: Request, e: Exception):
    log.error("未預期的錯誤 %s %s", request.method, request.url.path)
    return JSONResponse(ApiError(500, "SERVER_ERROR", "系統發生錯誤，資料未變更", "請稍後再試；若持續發生請聯絡管理者").body, 500)
