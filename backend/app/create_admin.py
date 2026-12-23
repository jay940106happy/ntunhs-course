"""建立第一個管理者：python -m app.create_admin 員工編號 姓名 信箱"""
import getpass
import sys

from .account import check_email, hash_new_password
from .core import ApiError
from .db import connect, create_schema, one

if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    login_id, name, email = sys.argv[1:]
    db = connect()
    create_schema(db)
    if one(db, "SELECT 1 FROM users WHERE login_id=%s", login_id):
        sys.exit("帳號已存在")
    try:
        check_email(email)
        hashed = hash_new_password(getpass.getpass("設定密碼（至少 8 碼，含英文和數字）："))
    except ApiError as e:
        sys.exit(e.body["error"]["suggestion"])
    db.execute("INSERT INTO users(login_id,password_hash,role,name,email) VALUES (%s,%s,'ADMIN',%s,%s)", (login_id, hashed, name, email))
    db.close()
    print("已建立管理者", login_id)
