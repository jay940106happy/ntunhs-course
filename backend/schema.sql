-- 北護智慧選課預選模擬系統 資料庫 (PostgreSQL)
-- 建立：python import_courses.py（會自動執行本檔並匯入 data/ 內的真實課程）

-- ========== 基礎資料 ==========

CREATE TABLE departments (
  id    INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE
);

CREATE TABLE terms (
  code         TEXT PRIMARY KEY,               -- 1151 = 115 學年度上學期
  name         TEXT NOT NULL,
  archive_at   TIMESTAMPTZ,                       -- 管理者設定的封存時間
  archived_at  TIMESTAMPTZ                        -- 實際封存時間；有值 = 該學期唯讀
);

CREATE TABLE periods (
  period      INTEGER PRIMARY KEY CHECK (period BETWEEN 1 AND 14),
  start_time  TEXT NOT NULL,
  end_time    TEXT NOT NULL
);

-- ========== 帳號 ==========

-- 類別圖的 User / Account / Administrator / Student 合併為一張表，以 role 區分
CREATE TABLE users (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  login_id       TEXT  NOT NULL UNIQUE,    -- 學號或員工編號
  password_hash  TEXT,                    -- NULL = 尚未透過連結設定密碼
  role           TEXT  NOT NULL CHECK (role IN ('ADMIN', 'STUDENT')),
  status         TEXT  NOT NULL DEFAULT 'ACTIVE'
                 CHECK (status IN ('ACTIVE', 'DISABLED', 'LOCKED')),
  failed_count   INTEGER     NOT NULL DEFAULT 0, -- 連續登入失敗次數
  name           TEXT  NOT NULL,
  email          TEXT NOT NULL,
  department_id  INTEGER REFERENCES departments(id), -- 學生：就讀系所；管理者：所屬單位
  grade          INTEGER,                        -- 只有學生有
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CHECK (role = 'ADMIN' OR (department_id IS NOT NULL AND grade IS NOT NULL))
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,               -- 只存 SHA-256，不存 token 原文
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE password_reset_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ                         -- 有值 = 已使用，不可再用
);

-- 學分上下限：系所、年級留空代表全部適用；多筆符合時取條件最明確者
CREATE TABLE credit_rules (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  term_code      TEXT NOT NULL REFERENCES terms(code),
  department_id  INTEGER REFERENCES departments(id),
  grade          INTEGER,
  min_credits    INTEGER NOT NULL CHECK (min_credits >= 0),
  max_credits    INTEGER NOT NULL,
  CHECK (max_credits >= min_credits)
);
CREATE UNIQUE INDEX uq_credit_rules
  ON credit_rules(term_code, COALESCE(department_id, 0), COALESCE(grade, 0));

-- ========== 課程 ==========

-- 公開資料只有姓名，同名教師會視為同一人
CREATE TABLE teachers (
  id     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name   TEXT NOT NULL UNIQUE,
  title  TEXT,
  email  TEXT
);

CREATE TABLE courses (
  id        INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code      TEXT    NOT NULL UNIQUE,              -- 課程全碼前 11 碼：系所 5＋科目 4＋組別 2
  name_zh   TEXT    NOT NULL,
  name_en   TEXT,
  credits   INTEGER NOT NULL CHECK (credits >= 0),
  summary   TEXT
);

CREATE TABLE offerings (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  term_code        TEXT    NOT NULL REFERENCES terms(code),
  full_code        TEXT    NOT NULL CHECK (length(full_code) = 14), -- 課程全碼，學期內唯一
  course_id        INTEGER NOT NULL REFERENCES courses(id),
  category         TEXT    NOT NULL,              -- 課別；同一科目不同學期可能不同
  department_id    INTEGER NOT NULL REFERENCES departments(id),
  program          TEXT    NOT NULL,              -- 部別＋學制，例如 日間部四技
  grade            INTEGER NOT NULL,
  class_name       TEXT    NOT NULL,              -- 例如 資日四技1年A0班
  classroom        TEXT,
  week_text        TEXT    NOT NULL,              -- 顯示用：全18週、第1~9週
  week_mask        INTEGER NOT NULL CHECK (week_mask > 0), -- 第 n 週上課 = 第 n-1 位元為 1
  capacity         INTEGER NOT NULL CHECK (capacity >= 0),
  capacity_source  TEXT    NOT NULL               -- 名額來源：真實備註／假設值／管理者輸入
                   CHECK (capacity_source IN ('REMARK', 'ASSUMED', 'ADMIN')),
  enrolled         INTEGER CHECK (enrolled >= 0), -- 可能因加簽而大於 capacity
  seats_as_of      TEXT    NOT NULL,              -- 人數資料時間
  remark           TEXT,                          -- 修課限制等重要訊息
  version          INTEGER NOT NULL DEFAULT 1,    -- 重要欄位異動時 +1
  deleted_at       TIMESTAMPTZ                           -- 軟刪除
);
-- 只限制未刪除的班次，刪掉後可以重新建立同一班
CREATE UNIQUE INDEX uq_offerings_active
  ON offerings(term_code, full_code) WHERE deleted_at IS NULL;
CREATE INDEX idx_offerings_dept ON offerings(term_code, department_id);

-- 一班可有多位教師，也可能尚未排定教師（沒有資料列）
CREATE TABLE offering_teachers (
  offering_id  INTEGER NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
  teacher_id   INTEGER NOT NULL REFERENCES teachers(id),
  position     INTEGER NOT NULL,                  -- 顯示順序
  PRIMARY KEY (offering_id, teacher_id)
);
CREATE INDEX idx_offering_teachers ON offering_teachers(teacher_id);

-- 一節一列。兩班有相同的 (weekday, period)，而且上課週次重疊，才是衝堂
CREATE TABLE offering_slots (
  offering_id  INTEGER   NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
  weekday      INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  period       INTEGER NOT NULL REFERENCES periods(period),
  PRIMARY KEY (offering_id, weekday, period)
);
CREATE INDEX idx_slots_time ON offering_slots(weekday, period);

CREATE TABLE import_jobs (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id       INTEGER REFERENCES users(id),    -- 指令列匯入為 NULL
  term_code      TEXT      NOT NULL REFERENCES terms(code),
  file_name      TEXT NOT NULL,
  status         TEXT  NOT NULL DEFAULT 'RUNNING'
                 CHECK (status IN ('RUNNING', 'DONE', 'FAILED')),
  created_count  INTEGER NOT NULL DEFAULT 0,
  updated_count  INTEGER NOT NULL DEFAULT 0,
  failed_count   INTEGER NOT NULL DEFAULT 0,
  errors         JSONB   NOT NULL DEFAULT '[]',   -- [{"row":12,"reason":"學分不是數字"}]
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ
);

-- ========== 預選 ==========

CREATE TABLE preselection_lists (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id  INTEGER  NOT NULL REFERENCES users(id),
  term_code   TEXT NOT NULL REFERENCES terms(code),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, term_code)                  -- 每人每學期一份
);

CREATE TABLE preselection_items (
  id                 INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  list_id            INTEGER   NOT NULL REFERENCES preselection_lists(id) ON DELETE CASCADE,
  offering_id        INTEGER   NOT NULL REFERENCES offerings(id),
  priority           INTEGER NOT NULL CHECK (priority >= 1), -- 志願序，由後端重編為 1..n
  confirmed_version  INTEGER  NOT NULL,           -- 小於 offerings.version = 異動未確認
  UNIQUE (list_id, offering_id)
);
CREATE INDEX idx_items_offering ON preselection_items(offering_id);

-- ========== 模擬 ==========

CREATE TABLE simulations (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  list_id     INTEGER NOT NULL REFERENCES preselection_lists(id),
  seed        BIGINT NOT NULL CHECK (seed BETWEEN 0 AND 9007199254740991), -- JS 安全整數
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_simulations_list ON simulations(list_id, created_at);

CREATE TABLE simulation_items (
  id                 INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  simulation_id      INTEGER   NOT NULL REFERENCES simulations(id) ON DELETE CASCADE,
  offering_id        INTEGER   NOT NULL REFERENCES offerings(id),
  offering_version   INTEGER  NOT NULL,
  priority           INTEGER NOT NULL,
  seats              INTEGER  NOT NULL CHECK (seats >= 0),              -- C 名額
  applicants         INTEGER  NOT NULL CHECK (applicants >= 1),         -- N 申請人數（含本人）
  waitlist_seats     INTEGER  NOT NULL DEFAULT 0 CHECK (waitlist_seats >= 0), -- B 備取名額
  rank               INTEGER  NOT NULL,                                 -- 本人抽到的順位
  result             TEXT NOT NULL
                     CHECK (result IN ('ADMITTED', 'WAITLISTED', 'REJECTED')),
  snapshot           JSONB    NOT NULL,           -- 當時的課名、學分、教師、教室、時段
  UNIQUE (simulation_id, offering_id),
  CHECK (rank BETWEEN 1 AND applicants)
);
-- 中選機率 min(1, C/N) 與備取順位 rank - C 可直接算出，不另存

-- ========== 通知與稽核 ==========

CREATE TABLE notifications (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message     TEXT   NOT NULL,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at);

CREATE TABLE audit_logs (                         -- 至少保留 1 年
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id),        -- 系統排程為 NULL
  action      TEXT NOT NULL,               -- LOGIN, LOGOUT, IMPORT, USER_UPDATE, ARCHIVE…
  detail      JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_time ON audit_logs(created_at);

-- ========== 固定資料：節次時間（需求書圖 6-5） ==========

INSERT INTO periods (period, start_time, end_time) VALUES
  (1,  '08:10', '09:00'), (2,  '09:10', '10:00'), (3,  '10:10', '11:00'),
  (4,  '11:10', '12:00'), (5,  '12:40', '13:30'), (6,  '13:40', '14:30'),
  (7,  '14:40', '15:30'), (8,  '15:40', '16:30'), (9,  '16:40', '17:30'),
  (10, '17:40', '18:30'), (11, '18:35', '19:25'), (12, '19:30', '20:20'),
  (13, '20:25', '21:15'), (14, '21:20', '22:10');
