#!/usr/bin/env python3
"""把微信明文库的新消息按游标增量导出成 JSONL，供聊天记录中心「我的微信」同步使用（只读、不联网）。

stdin：{"cursors": {"message_0.db/Msg_xxx": 最后同步的 local_id, ...}, "max_rows": 20000}
stdout 每行一个 JSON：
  {"t":"meta","self":我的username,"self_name":我的昵称}
  {"t":"conv","key":username,"name":会话名,"kind":"single"|"group"}   某会话本批第一条消息之前输出
  {"t":"msg","conv":username,"key":"db/table:local_id","sender_id":..,"sender_name":..,"ts":秒,"time":"YYYY-MM-DD HH:MM:SS","content":..}
  {"t":"cursor","key":"db/table","last":local_id}
  {"t":"done","rows":本批条数,"more":是否还有没导完的}
"""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path

YICHEN = Path(os.environ.get("YICHEN_WECHAT_DIR", "/Volumes/512G/repos/yichen-skills/yichen-wechat-local-vault"))
sys.path.insert(0, str(YICHEN / "scripts"))
import vault_cli as vc  # noqa: E402

CONFIG_FILE = Path("~/.config/wechat-local-vault.json").expanduser()
# 系统会话/公众号不进聊天记录中心：内容是推送，不是人与人的聊天关系
SKIP_USERNAMES = {
    "filehelper", "fmessage", "medianote", "floatbottle", "newsapp", "weixin", "notifymessage", "tmessage",
    "qmessage", "qqmail", "qqsync", "brandsessionholder", "brandservicesessionholder", "@placeholder_foldgroup",
    "notification_messages", "opencustomerservicemsg", "officialaccounts", "mphelper", "exmail_tool",
}


def skip_chat(username: str) -> bool:
    return not username or username in SKIP_USERNAMES or username.startswith("gh_") or username.startswith("@")


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")


def resolve_self(cfg: dict, contacts: dict) -> str:
    wxid = str(cfg.get("wxid") or "")
    # 配置里是数据目录名（username + 后缀），取通讯录里最长的前缀匹配
    candidates = [u for u in contacts if u and wxid.startswith(u)]
    return max(candidates, key=len) if candidates else wxid


def with_retry(fn, *args):
    for attempt in range(4):  # 实时解密服务写页时持有排它锁，偶发 busy
        try:
            return fn(*args)
        except sqlite3.OperationalError:
            if attempt == 3:
                raise
            time.sleep(0.5)


def export(decrypted: Path, cursors: dict, max_rows: int, me: str, contacts: dict) -> tuple[int, bool]:
    md5_map = {hashlib.md5(u.encode()).hexdigest(): u for u in contacts}
    total = 0
    for db_path in vc.message_dbs(decrypted):
        if not db_path.stem.split("_")[-1].isdigit():
            continue  # message_fts / message_resource 等辅助库
        con = vc.connect(db_path)
        try:
            name2id = vc.load_name2id(con)
            for username in name2id.values():
                md5_map.setdefault(hashlib.md5(username.encode()).hexdigest(), username)
            tables = [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Msg_%' ORDER BY name")]
            for table in tables:
                username = md5_map.get(table[4:], "")
                if skip_chat(username):
                    continue
                key = f"{db_path.name}/{table}"
                last = int(cursors.get(key) or 0)
                cols = vc.message_columns(con, table)
                if not cols.get("local_id"):
                    continue
                sql, _ = vc.build_select_sql(table, cols, None, None, None, None, None)
                sql = sql.replace(" ORDER BY create_time DESC", f" WHERE {cols['local_id']} > ? ORDER BY {cols['local_id']} LIMIT ?")
                remaining = max_rows - total
                rows = con.execute(sql, (last, remaining)).fetchall()
                if not rows:
                    continue
                is_group = "@chatroom" in username
                contact = contacts.get(username)
                chat = {"username": username, "display_name": (contact or {}).get("display_name") or username, "is_group": is_group}
                emit({"t": "conv", "key": username, "name": chat["display_name"], "kind": "group" if is_group else "single"})
                for row in rows:
                    m = vc.row_to_message(row, db_path.name, table, chat, contacts, name2id)
                    sender_id = m["sender_username"]
                    if not sender_id and not is_group:
                        sender_id = me if m["sender"] == "我" else username
                    sender_name = vc.display_name(sender_id, contacts) if sender_id else ""
                    if sender_id == me:
                        sender_name = vc.display_name(me, contacts)
                    if not sender_id and not sender_name:
                        sender_name = "系统消息"
                    ts = int(m["timestamp"] or 0)
                    emit({"t": "msg", "conv": username, "key": f"{key}:{m['local_id']}", "sender_id": sender_id,
                          "sender_name": sender_name, "ts": ts,
                          "time": datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S") if ts else "1970-01-01 00:00:00",
                          "content": m["content"]})
                    last = max(last, int(m["local_id"] or 0))
                emit({"t": "cursor", "key": key, "last": last})
                total += len(rows)
                if total >= max_rows:
                    return total, True
        finally:
            con.close()
    return total, False


def main() -> int:
    payload = json.loads(sys.stdin.read() or "{}")
    cfg = json.loads(CONFIG_FILE.read_text())
    decrypted = vc.resolve_decrypted_dir(None)
    contacts, _ = with_retry(vc.load_contacts, decrypted)
    me = resolve_self(cfg, contacts)
    emit({"t": "meta", "self": me, "self_name": vc.display_name(me, contacts)})
    max_rows = max(100, min(int(payload.get("max_rows") or 20000), 100000))
    rows, more = with_retry(export, decrypted, payload.get("cursors") or {}, max_rows, me, contacts)
    emit({"t": "done", "rows": rows, "more": more})
    return 0


if __name__ == "__main__":
    sys.exit(main())
