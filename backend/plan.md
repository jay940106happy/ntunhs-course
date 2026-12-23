北護智慧選課預選模擬系統：後端開發計畫
更新日期：2026-12-23

1. 目標
學生可查課、排預選課表、模擬抽籤；管理者可維護課程、帳號與學期。本系統只供模擬，不是正式選課。

2. 技術
後端：Python、FastAPI
資料庫：PostgreSQL，共 19 張表
部署：Vultr、Caddy（HTTPS）
課程資料：北護公開課程，1151 學期 1,274 班、1152 學期 827 班
3. 功能與進度
模組	功能	狀態
帳號	登入、權限、錯 5 次鎖定、重設密碼	完成
課程	條件查詢、詳情、分頁	完成
預選	加入、移除、衝堂、學分、額滿確認、志願序	完成
模擬	抽籤、機率、歷史紀錄	完成
管理	課程維護、CSV／Excel 匯入、帳號、學期	完成
其他	通知、學期封存、稽核、備份	完成
寄信	寄送設定密碼連結	待實測
部署	上線到 Vultr	未開始
4. 前端串接重點
API 以 /api 開頭，欄位用 camelCase，文件在 /api/docs。
登入狀態由 cookie 保存，前端不用處理 token，但必須與 /api 同網域。
錯誤時直接顯示回傳的 message 與 suggestion。
加入、移除課程會立即存檔，並回傳完整清單。
名額多為假設值（大學部 55、研究所 16），capacitySource 為 ASSUMED 時請標示。
PDF／PNG 匯出由前端製作。
功能	API（省略 /api）
登入／登出	POST /auth/login、POST /auth/logout
忘記／重設密碼	POST /auth/forgot-password、POST /auth/reset-password
個人資料	GET /me、PATCH /me、PUT /me/password
通知	GET /me/notifications、POST /me/notifications/{notification_id}/read
查詢選項	GET /meta、GET /teachers
課程	GET /offerings、GET /offerings/{offering_id}
預選清單	GET /preselections/{term}
加入／移除	POST /preselections/{term}/items、DELETE /preselections/{term}/items/{item_id}
志願序	PUT /preselections/{term}/order
確認異動	POST /preselections/{term}/items/{item_id}/confirm
模擬	POST /simulations、GET /simulations、GET /simulations/{simulation_id}
管理課程	POST /admin/offerings、PUT /admin/offerings/{offering_id}、DELETE /admin/offerings/{offering_id}
匯入	POST /admin/imports、GET /admin/imports/{job_id}
管理帳號	GET /admin/users、POST /admin/users、PATCH /admin/users/{user_id}、POST /admin/users/{user_id}/password-reset
管理學期	GET /admin/terms、PUT /admin/terms/{term}、PUT /admin/terms/{term}/credit-rules、POST /admin/terms/{term}/archive
5. 規則與安全
中選機率：min(1, 名額 / 申請人數)，志願序不影響抽籤。
衝堂：同星期、同節次，且上課週次重疊。
密碼以 Argon2 雜湊，權限一律由後端檢查。
資料庫每日備份，保留 30 天。
