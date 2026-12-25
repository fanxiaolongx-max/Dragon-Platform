#!/usr/bin/env python3
"""聊天记录中心「我的微信」按需解析媒体（只读微信目录和明文库，不联网）。

stdin：{"keys": ["message_0.db/Msg_<md5>:<local_id>", ...], "decode_limit": 40}
stdout：{"<key>": {"kind": "图片|视频|文件|语音", "local": bool, "quality": .., "view": 可直接显示的图片路径,
                  "file": 视频/文件路径, "voice": mp3 路径, "name": .., "size": .., "note": ..}, ...}

图片解码、视频封面复用 wv_view 的缓存（/Volumes/512G/wechat-local-vault/media-cache，目录 700、文件 600）；
语音从 media_*.db 取 SILK 转 mp3，缓存在 media-cache/voice/。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import tempfile
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # 以 python -I 运行时不会自动带上脚本目录
import wv_media as wm  # noqa: E402
import wv_view as wv  # noqa: E402

vc = wm.vc
VOICE_CACHE = wm.VAULT / "media-cache" / "voice"
KEY_RE = re.compile(r"(message_\d+\.db)/(Msg_[0-9a-f]{32}):(\d+)")


def voice_info(dec, voices, chat_user: str, row: dict, key: str) -> dict:
    info = {"kind": "语音", "local": False}
    target = VOICE_CACHE / f"{hashlib.sha256(key.encode()).hexdigest()[:24]}.mp3"
    if target.is_file() and target.stat().st_size > 0:
        info.update(local=True, voice=str(target))
        return info
    data = voices.get(chat_user, row["local_id"], row["timestamp"], row.get("server_id"))
    if not data:
        info["note"] = "本机没有这条语音（微信可能清理过缓存）"
        return info
    wm.secure_dir(VOICE_CACHE)
    wm.silk_to_mp3(data, target)
    info.update(local=True, voice=str(target))
    return info


def cache_archive_file(info: dict) -> None:
    # Keep the web API allowlist unchanged. Only stage the requested archived file.
    if not info.get("file"):
        return
    from wv_archive import ROOT
    source = Path(info["file"]).resolve()
    if not source.is_relative_to(ROOT / "media/msg"):
        return
    target = wm.secure_dir(wm.VAULT / "media-cache/archive") / (
        hashlib.sha256(str(source).encode()).hexdigest() + source.suffix)
    if not target.exists() or target.stat().st_size != source.stat().st_size or target.stat().st_mtime_ns < source.stat().st_mtime_ns:
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
            try:
                with source.open("rb") as f:
                    shutil.copyfileobj(f, tmp)
                tmp.flush()
                os.replace(tmp.name, target)
            finally:
                Path(tmp.name).unlink(missing_ok=True)
    info.setdefault("name", source.name)
    info["file"] = str(target)


def link_info(dec, row: dict) -> dict | None:
    """分享的网页/音乐卡片（appmsg type 3/4/5）返回原网址；引用、小程序、视频号等没有可用网址。"""
    _, content = wv._raw(dec, row)
    start = content.find("<msg")
    if start < 0:
        return None
    try:
        app = wm.ET.fromstring(content[start:]).find("appmsg")
    except wm.ET.ParseError:
        return None
    if app is None or (app.findtext("type") or "").strip() not in {"3", "4", "5"}:
        return None
    url = (app.findtext("url") or "").strip()
    return {"kind": "链接", "url": url} if re.match(r"https?://", url, re.I) else None


def main() -> int:
    payload = json.loads(sys.stdin.read() or "{}")
    keys = [k for k in payload.get("keys") or [] if isinstance(k, str)][:80]
    budget = [max(0, min(int(payload.get("decode_limit") or 40), 80))]
    dec = vc.resolve_decrypted_dir(None)
    contacts, _ = vc.load_contacts(dec)
    md5_map = {hashlib.md5(u.encode()).hexdigest(): u for u in contacts}
    hl_path = dec / "hardlink/hardlink.db"
    hardlink = vc.connect(hl_path) if hl_path.exists() else None
    cons: dict = {}
    voices = None
    out: dict = {}
    for key in keys:
        match = KEY_RE.fullmatch(key)
        if not match:
            out[key] = {"error": "无效的消息标识"}
            continue
        db_name, table, local_id = match.group(1), match.group(2), int(match.group(3))
        try:
            if db_name not in cons:
                con = vc.connect(dec / "message" / db_name)
                for username in vc.load_name2id(con).values():
                    md5_map.setdefault(hashlib.md5(username.encode()).hexdigest(), username)
                cons[db_name] = con
            con = cons[db_name]
            r = con.execute(f"SELECT local_type, create_time, server_id FROM [{table}] WHERE local_id=?", (local_id,)).fetchone()
            chat_user = md5_map.get(table[4:], "")
            if not r or not chat_user:
                out[key] = {"error": "找不到这条消息"}
                continue
            row = {"db": db_name, "table": table, "local_id": local_id, "local_type": r[0],
                   "timestamp": int(r[1] or 0), "server_id": r[2]}
            if (int(r[0] or 0) & 0xFFFFFFFF) == 34:
                if voices is None:
                    voices = wm.Voices(dec)
                out[key] = voice_info(dec, voices, chat_user, row, key)
            else:
                out[key] = (wv.describe(dec, chat_user, row, budget, hardlink)
                            or ((int(r[0] or 0) & 0xFFFFFFFF) == 49 and link_info(dec, row)) or {"kind": None})
                cache_archive_file(out[key])
        except Exception as error:  # noqa: BLE001 单条失败不影响同批其他消息
            out[key] = {"error": f"{type(error).__name__}: {str(error)[:120]}"}
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
