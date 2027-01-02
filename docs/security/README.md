# 資安檢測報告

- 檢測日期：2027-01-02
- 受測程式版本：commit `db10039`（之後的提交只新增文件與報告）
- 通過條件：無中風險 (Medium)、高風險 (High/Critical) 問題

## 結果摘要

| 檢測 | 工具 | 範圍 | High | Medium | Low | 報告 |
|---|---|---|---:|---:|---:|---|
| 原始碼 | Semgrep 1.190.0 | 全部原始碼與設定 | 0 | 0 | 0 | [JSON](sast/semgrep.json) |
| 原始碼 | Bandit | `backend/app` | 0 | 0 | 3 | [文字](sast/bandit.txt)、[JSON](sast/bandit.json) |
| 金鑰外洩 | Gitleaks 8.30.1 | 完整 Git 歷史 | 0 | 0 | 0 | [JSON](sast/gitleaks.json) |
| 相依套件 | pip-audit | Python 套件 | 0 | 0 | 0 | [文字](sast/pip-audit.txt) |
| 相依套件 | npm audit | 前端套件 | 0 | 0 | 0 | [文字](sast/npm-audit.txt) |
| 網站弱點 | OWASP ZAP 2.17.1 | 管理者身分 | 0（另有 1 項誤報） | 0 | 0 | [HTML](zap/zap-admin.html)、[JSON](zap/zap-admin.json) |
| 網站弱點 | OWASP ZAP 2.17.1 | 學生身分 | 0（另有 1 項誤報） | 0 | 0 | [HTML](zap/zap-student.html)、[JSON](zap/zap-student.json) |

Semgrep 規則集：`p/default`、`p/python`、`p/javascript`、`p/react`、`p/owasp-top-ten`、`p/dockerfile`、`p/secrets`。

## 弱點掃描環境

掃描對象是本機的拋棄式環境，不是對外的展示站：

- Caddy 2.11.9，沿用 `deploy/Caddyfile` 的路由與安全標頭，只改主機名稱、連接埠、靜態檔路徑與後端位址，並使用自簽憑證。
- FastAPI 後端與獨立的 PostgreSQL 18 資料庫，匯入 1151 學期課程與兩個測試帳號。部署設定使用 PostgreSQL 16。
- ZAP 匯入後端產生的 OpenAPI 定義，執行爬蟲、Ajax 爬蟲、被動與主動掃描。掃描計畫見 [scan-plan.yaml](zap/scan-plan.yaml)（學生身分使用相同計畫）。
- 排除 `/api/auth/logout`，避免掃描中途登出。

Docker 映像檔未在本次建置或掃描。展示站使用 Nginx，需自行套用 `deploy/nginx-security-headers.conf`。

## 誤報判定

### ZAP 6「Path Traversal」：`POST /api/auth/forgot-password`，參數 `loginId`

原始掃描（[未過濾報告](zap/unfiltered/)）標為 High，信心度 Low。判定為誤報：

1. ZAP 以網址末段 `forgot-password` 當作帳號送出，再用 38 字元的固定字串作對照。
2. 後端限制 `loginId` 最多 30 字元，所以前者回 200、後者回 400。ZAP 把這個差異視為讀到了檔案。
3. `loginId` 只用於參數化的資料庫查詢，程式沒有用它組成任何檔案路徑（`backend/app/account.py` 的 `forgot_password`）。
4. 無論帳號是否存在，回應內容相同，這是避免帳號列舉的設計。

過濾方式：ZAP `alertFilter`，僅限此規則、此網址、此參數。

### Semgrep `sqlalchemy-execute-raw-query`（`backend/app/db.py` 兩處）

本專案未使用 SQLAlchemy。兩處傳入的是 `psycopg.sql` 組合物件，識別字已跳脫、值已參數化，以 `nosemgrep` 註記並在程式中寫明理由。

## 保留的低風險項目

Bandit 的 3 項 Low 都在 `backend/app/jobs.py` 的資料庫備份：使用 `subprocess` 呼叫 `pg_dump`。指令以串列傳入、不經 shell，內容來自伺服器環境變數，使用者無法控制。

## 本次修正

首次掃描（commit `9b44576`）：Bandit 9 項 Medium、Semgrep 8 項。修正內容：

- SQL 字串拼接改用 `psycopg.sql` 與固定的條件字串。
- 前後端容器改以非 root 帳號執行。
- GitHub Actions 固定到 commit SHA、Python 套件固定版本。
- 新增 CSP、HSTS、防點擊劫持等安全標頭。
- 字型改由本站提供，正式環境關閉互動式 API 文件。

## 重新執行

```bash
semgrep scan --metrics=off --config p/default --config p/python --config p/javascript --config p/react --config p/owasp-top-ten --config p/dockerfile --config p/secrets .
```

```bash
bandit -r backend/app
```

```bash
gitleaks git . --log-opts=--all
```
