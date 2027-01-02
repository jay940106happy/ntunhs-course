# 正式環境部署（Vultr + Docker Compose + Caddy）

## 架構

- Caddy 對外提供 HTTPS 與 React 靜態網站。
- 同一個網域的 `/api/*` 反向代理至 FastAPI，因此登入 Cookie 不需要跨網域設定。
- PostgreSQL 僅在 Docker 私有網路內，不對公網開放。
- 後端容器包含 PostgreSQL client，排程可執行每日資料庫 dump。

## 伺服器需求

- Ubuntu 22.04/24.04 x64，建議至少 2 vCPU、4 GB RAM。
- DNS A 記錄指向伺服器 IPv4；若設定 AAAA，必須確保 IPv6 可連線。
- 防火牆開放 TCP 80、443；可選 UDP 443（HTTP/3）。SSH 僅允許管理者來源。
- 安裝 Docker Engine 與 Docker Compose plugin。

## 初次部署

1. 將 Repository 的 `main` 分支 clone 到伺服器：

   ```bash
   git clone https://github.com/jay940106happy/ntunhs-course.git
   cd ntunhs-course
   ```

2. 建立環境設定：

   ```bash
   cp .env.example .env
   nano .env
   ```

   設定真正的 `SITE_DOMAIN`。使用 `openssl rand -hex 32` 產生 `POSTGRES_PASSWORD`，避免連線 URL 保留字元造成解析問題。不要把真實 `.env` 提交到 Git。若需要寄送帳號設定與重設密碼信，請在 `.env` 填入 SMTP_HOST、SMTP_PORT、SMTP_USER、SMTP_PASSWORD、MAIL_FROM。

3. 建置並啟動：

   ```bash
   docker compose up -d --build
   ```

4. 第一次建立資料表並匯入課程 CSV：

   ```bash
   docker compose exec backend python -m app.import_courses
   ```

   匯入可重複執行，會依課程唯一鍵更新資料；不要在每次容器重啟時自動執行，以免覆蓋管理者後續維護的課程欄位。

5. 建立第一位管理者：

   ```bash
   docker compose exec backend python -m app.create_admin 員工編號 管理者姓名 管理者信箱
   ```

   指令會互動式要求輸入密碼。不要將正式帳密貼到公開 Issue、聊天或程式碼。

6. 驗證首頁 `https://你的網域/` 回 200、未登入的 `/api/me` 回 401。確認登入 Cookie、課程查詢及登出正常。正式環境不開放 `/api/docs`。

## 更新版本

```bash
git pull --ff-only origin main
docker compose up -d --build
```

更新後檢查 `docker compose ps`、`docker compose logs --tail=100 backend web`。

從舊版（容器以 root 執行）升級時，啟動前要先把既有 volume 交給新的非 root 帳號，只需執行一次：

```bash
docker compose build
docker compose run --rm --no-deps --user root backend chown -R app:app /backups
docker compose run --rm --no-deps --user root web chown -R app /data /config
docker compose up -d
```

## 備份

排程會每天使用 `pg_dump` 將備份放入 Docker volume `backup_data`，保留 30 天。此 volume 與資料庫 volume 一樣仍位於同一台 VPS；正式環境必須另外將備份複製到異地主機或物件儲存，並定期演練還原。不要把同一台 VPS 的 volume 當成異地備份。

## 安全注意事項

- 不要對公網開放 PostgreSQL 5432。
- 定期更新 Ubuntu、Docker image 與相依套件，限制 SSH 來源。
- `.env`、密碼、私鑰、SMTP 憑證與真實學生資料不得提交到 Git。
- 本系統僅供課程查詢與選課模擬，不取代校方正式選課系統。

## 上線限制

此設定已提供可重複部署的容器架構，但真正公開上線仍需要管理者提供可用 VPS、DNS 與防火牆設定，並完成首次資料匯入、管理者建立、SMTP（如需）與異地備份驗收。
