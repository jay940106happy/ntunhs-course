# 北護智慧選課預選模擬系統 — 後端開發計畫

## 1. 專案目標

提供學生課程查詢、預選、課表規劃及抽籤模擬功能，並提供管理者課程、帳號及學期管理功能。本系統為課程專案及選課模擬工具，不直接執行學校正式選課。

## 2. 技術架構

- Python、FastAPI：REST API 與 Swagger 文件。
- SQLAlchemy、Alembic：資料庫操作與版本遷移。
- PostgreSQL：正式資料庫；SQLite 供本機展示。
- Docker Compose：本機整合環境；正式部署規劃使用 Nginx、HTTPS。
- 前後端分離，透過 JSON API 溝通。

## 3. 後端功能規劃

| 模組 | 功能 |
| --- | --- |
| 帳號與權限 | 登入、登出、學生與管理者權限、帳號鎖定、密碼重設、個人設定 |
| 課程查詢 | 依學期、系所、課名、教師、星期、節次等條件查詢；課程詳情與分頁 |
| 預選與課表 | 加入及移除課程、衝堂檢查、學分上下限、額滿確認、志願序與儲存 |
| 抽籤模擬 | 依可用名額及預估申請人數模擬，回傳結果、機率與課表；保留歷史紀錄 |
| 管理功能 | 課程新增、修改、刪除、CSV／Excel 匯入、帳號與學期規則管理 |
| 通知與封存 | 課程異動通知、學期封存、歷史查詢、PDF／PNG 匯出、稽核紀錄 |

## 4. 前後端串接約定

- API 路徑統一使用 `/api/v1`，欄位使用 camelCase，登入後以 `Authorization: Bearer <accessToken>` 傳送存取憑證。
- 正式 API 網址待部署後提供；Swagger 位於 `/docs`，OpenAPI 規格位於 `/openapi.json`。
- 前端依後端回傳的權限、衝堂、學分與名額狀態顯示提示，不自行取代後端驗證。

| 功能 | API（省略 `/api/v1`） |
| --- | --- |
| 登入／登出 | `POST /auth/login`、`POST /auth/logout` |
| 個人資料 | `GET /me`、`PUT /me` |
| 課程查詢 | `GET /offerings`、`GET /offerings/{id}`、`GET /course-options` |
| 預選清單 | `GET /me/preselection-lists/{code}` |
| 加入／移除課程 | `POST /me/preselection-lists/{code}/items`、`DELETE /me/preselection-lists/{code}/items/{offering_id}` |
| 志願序／儲存 | `PUT /me/preselection-lists/{code}/priority`、`POST /me/preselection-lists/{code}/save` |
| 抽籤模擬／歷史 | `POST /me/simulations`、`GET /me/simulations`、`GET /me/simulations/{id}` |
| 結果匯出 | `GET /me/simulations/{id}/export?format=pdf`（亦支援 png） |
| 通知 | `GET /me/notifications` |
| 管理課程／匯入 | `POST /admin/offerings`、`PUT /admin/offerings/{id}`、`POST /admin/course-imports` |
| 管理帳號／學期 | `GET /admin/users`、`POST /admin/users`、`GET /admin/terms`、`POST /admin/terms` |

登入請求包含 `username`、`password`；回傳 `accessToken`、`tokenType`、`expiresAt`、`user`。課程查詢回傳 `items`、`total`、`page`、`pageSize`，至少提供一項查詢條件。預選清單回傳 `revision`、`creditTotal`、`conflicts`、`canSimulate` 等欄位。完整請求與回傳規格以後續發布的 API 文件為準。

抽籤模擬不代表校方實際選課結果；機率依 `min(1, capacity / applicants)` 計算。課程名額未知時不視為零，時間及名額以資料來源提供的內容為準。

## 5. 資料庫與安全

主要資料表包含使用者、登入工作階段、課程、班次、上課時段、學期、預選清單、預選項目、模擬紀錄及通知。課程資料使用北護官方開課報表的 1151、1152 學期快照。密碼使用 Argon2 雜湊，後端執行角色權限驗證。正式環境需使用 HTTPS，資料庫每日備份並安排還原驗證。

