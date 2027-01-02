# 北護智慧選課預選模擬系統

系統分析與設計課程專題。提供課程查詢、預選課表、衝堂檢查、候補與抽籤模擬；**不會執行校方正式選課**。

## 系統架構圖

```mermaid
flowchart TD
    U[學生與管理員瀏覽器] -->|HTTPS| N[Nginx]
    N -->|首頁與靜態資源| F[React 18 / Vite dist]
    N -->|/api/| A[Uvicorn / FastAPI]
    A --> B[帳號與角色驗證]
    B --> C[查課、預選、模擬與後台管理]
    C -->|psycopg| D[(PostgreSQL)]
    B -->|密碼設定與重設| E[SMTP]
    A --> J[排程與匯入工作]
    J --> D
    J -->|pg_dump| K[本機備份目錄]
```

學生和管理員共用登入入口。瀏覽器透過同源 Cookie 維持工作階段，後端逐次檢查角色。預選會檢查週次、節次、學分和課程版本。模擬只計算個人順位，保留當次快照，不會占用校方名額。

圖中是展示站的 Nginx 架構。下方另提供儲存庫內的 Compose 部署方式，使用 Caddy 供應靜態檔與代理 API。兩種方式擇一。

## 專案結構

- `frontend/`：Figma 對應的 React 介面、課程查詢、預選課表及互動元件。
- `backend/app/`：帳號、課程、預選、模擬、管理與排程 API。
- `backend/data/`：1151、1152 學期課程 CSV。
- `backend/schema.sql`、`backend/waitlist.sql`：PostgreSQL schema。
- `deploy/`、`docker-compose.yml`：Caddy 與正式環境部署設定。

## 本機開發

需求：Node.js 22+、Python 3.12+、PostgreSQL 16。

先建立獨立 PostgreSQL 資料庫與擁有者。在 backend/.env 設定 DATABASE_URL 指向該庫、SITE_URL=http://localhost:5173 和 COOKIE_SECURE=0（僅限本機 HTTP）。學生首次設定及重設密碼需要可用的 SMTP 服務。下列建立管理員指令只在首次執行，請換成自己的信箱並依提示設定密碼。

```bash
cd backend
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
# 先依下方說明建立 backend/.env
python -m app.import_courses
python -m app.create_admin labAdmin 管理員 admin@example.org
python -m uvicorn app.main:app --reload
```

前端（另一個終端機）：

```bash
cd frontend
npm ci
npm run dev
```

Vite 開發伺服器會將 `/api` 代理到 `http://localhost:8000`。在 backend/.env 加上 `API_DOCS=1` 後，API 文件位於 `http://localhost:8000/api/docs`（預設關閉，正式環境請勿開啟）。

## 展示站部署方式（Linux、Nginx、systemd）

1. 在乾淨的版本目錄執行上述前後端安裝步驟。正式環境改用獨立服務帳號、正式資料庫和 HTTPS 網址，設定 COOKIE_SECURE=1、SITE_URL 與 BACKUP_DIR。為備份目錄配置服務帳號寫入權限，安裝相容的 pg_dump。另設定 SMTP_HOST、SMTP_PORT、SMTP_USER、SMTP_PASSWORD、MAIL_FROM，未設定郵件主機時不會寄信或記錄連結。
2. 從 frontend 執行 `npm ci` 與 `npm run build`。將 dist 內容放至專案專用網站目錄。首次匯入與建帳在 backend 執行，正式服務不加 --reload。
3. 以 systemd 管理後端，WorkingDirectory 指向 backend，ExecStart 使用虛擬環境中 Python 的絕對路徑，接 `-m uvicorn app.main:app --host 127.0.0.1 --port 8115`。保持單一程序，避免重複執行排程。服務名為 ntunhs115。
4. DNS 指向主機，取得該網域的 HTTPS 憑證。在專案專屬的 Nginx TLS server 區塊內設定 root 指向上述網站目錄，`include` [安全標頭設定](deploy/nginx-security-headers.conf)，加入以下規則。

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:8115;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
location /assets/ { try_files $uri =404; }
location / { try_files $uri $uri/ /index.html; }
```

5. 執行 `sudo systemctl daemon-reload`、`sudo systemctl enable --now ntunhs115`、`sudo nginx -t && sudo systemctl reload nginx`。驗證首頁回 200，未登入的 /api/me 回 401，再測試兩種角色、匯入、預選與取消。更新前保存前版程式與資料庫備份，確認資料庫相容後才切回前版。

## 全新主機部署（Docker Compose 與 Caddy）

請依照 [正式環境部署說明](deploy/DEPLOY.md) 使用 Vultr Ubuntu VPS、Docker Compose 與 Caddy。正式環境需要自己的 VPS、網域 DNS 與安全密碼。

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

## 測試與協作紀錄

展示模式僅在瀏覽器切換模擬角色，不會連入正式 API。正式模式使用帳密與伺服器工作階段。

在 backend 的虛擬環境執行 `pip install -r requirements-dev.txt` 與 `python -m unittest discover -s tests -v`（設定 `TEST_DATABASE_URL` 指向可建立資料庫的 PostgreSQL 時，才會執行 API 整合測試），在 frontend 執行 `npm ci` 和 `npm run build`。[CI 定義](.github/workflows/ci.yml) 包含上述檢查。資安檢測方法、結果與原始報告見 [資安檢測報告](docs/security/README.md)。

[團隊分工](docs/team.md) · [小組提交摘要](docs/commits.md) · [整合分支歷史](https://github.com/jay940106happy/ntunhs-course/commits/develop/) · [主分支歷史](https://github.com/jay940106happy/ntunhs-course/commits/main/)
