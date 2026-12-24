# 北護智慧選課預選模擬系統

系統分析與設計課程專題。提供課程查詢、預選課表、衝堂檢查、候補與抽籤模擬；**不會執行校方正式選課**。

## 技術架構

- 前端：React 18 + Vite
- 後端：Python 3.12 + FastAPI
- 資料庫：PostgreSQL 16
- 正式服務：Docker Compose + Caddy（HTTPS）
- 前後端共用同一網域：Caddy 將 `/api/*` 轉送至 FastAPI，讓 HttpOnly 登入 Cookie 保持 same-origin。

## 專案結構

- `frontend/`：Figma 對應的 React 介面、課程查詢、預選課表及互動元件。
- `backend/app/`：帳號、課程、預選、模擬、管理與排程 API。
- `backend/data/`：1151、1152 學期課程 CSV。
- `backend/schema.sql`、`backend/waitlist.sql`：PostgreSQL schema。
- `deploy/`、`docker-compose.yml`：Caddy 與正式環境部署設定。

## 本機開發

需求：Node.js 22+、Python 3.12+、PostgreSQL 16。

後端：

```bash
cd backend
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
# 設定 DATABASE_URL 指向本機 PostgreSQL
python -m app.import_courses
uvicorn app.main:app --reload
```

前端（另一個終端機）：

```bash
cd frontend
npm ci
npm run dev
```

Vite 開發伺服器會將 `/api` 代理到 `http://localhost:8000`。API 文件：`http://localhost:8000/api/docs`。

## 正式部署

請依照 [正式環境部署說明](deploy/DEPLOY.md) 使用 Vultr Ubuntu VPS、Docker Compose 與 Caddy。正式環境需要自己的 VPS、網域 DNS 與安全密碼；本 Repository 不包含任何正式環境密鑰。

快速流程：

1. 將 DNS 指向 VPS，安裝 Docker Engine 與 Compose plugin。
2. `cp .env.example .env`，設定網域與資料庫密碼（建議用 `openssl rand -hex 32` 產生）。
3. `docker compose up -d --build`。
4. `docker compose exec backend python -m app.import_courses` 匯入課程。
5. 依部署文件建立第一位管理者、驗證登入與備份。

## 安全注意事項

- 不要提交 `.env`、資料庫密碼、SMTP 密碼、私鑰或真實學生個資。
- 登入 Cookie 為 HttpOnly；正式環境透過 HTTPS 並設定 `COOKIE_SECURE=1`。
- 資料庫不對公網開放；請設定異地備份並定期演練還原。
- 系統帳號需由管理者建立；不是每位使用者都能自行註冊。

## Git 分支

- `main`：主要穩定分支。
- `develop`：整合與開發分支。功能完成並驗收後再透過 Pull Request 合併至 `main`。
