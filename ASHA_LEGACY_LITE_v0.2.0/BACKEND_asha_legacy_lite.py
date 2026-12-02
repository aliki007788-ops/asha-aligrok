# -*- coding: utf-8 -*-
"""
ASHA Legacy Lite v0.1.1
Windows 7 + Python 3.8.10 | stdlib-only

این نسخه Legacy Lite است و جایگزین Backend کامل v0.2.0 نیست.
"""
from __future__ import print_function

import ast
import cgi
import datetime
import json
import mimetypes
import operator
import os
import re
import sqlite3
import sys
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
from urllib.parse import parse_qs, unquote, urlsplit

VERSION = "0.2.0"
HOST = "127.0.0.1"
PORT = int(os.environ.get("ASHA_PORT", "8000"))
MAX_BODY = 5 * 1024 * 1024
MAX_CALC_LEN = 200
MAX_CALC_DEPTH = 32
MAX_CALC_ABS = 10 ** 15
MAX_POW = 8
MAX_STATS_LEN = 100000
MAX_JSON_LEN = 200000
MAX_KNOWLEDGE_TEXT = 500000
ALLOWED_KNOWLEDGE_EXT = set([".txt", ".md", ".csv", ".json"])

HERE = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.join(HERE, "frontend")
STATIC_DIR = os.path.join(FRONTEND_DIR, "static")

if os.environ.get("ASHA_DATA_DIR"):
    DATA_DIR = os.path.abspath(os.path.expanduser(os.environ["ASHA_DATA_DIR"]))
else:
    local_app = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
    DATA_DIR = os.path.join(local_app, "ASHA", "LegacyLite")
if not os.path.isdir(DATA_DIR):
    os.makedirs(DATA_DIR)
DB_PATH = os.path.join(DATA_DIR, "asha_legacy_lite.sqlite3")

_db_lock = threading.Lock()


def utc_now():
    return datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def connect_db():
    con = sqlite3.connect(DB_PATH, timeout=20, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


def _table_names(con):
    rows = con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    return set([r[0] for r in rows])


def _table_columns(con, table_name):
    rows = con.execute("PRAGMA table_info(%s)" % table_name).fetchall()
    return set([r[1] for r in rows])


def _ensure_column(con, table_name, column_name, column_def):
    if table_name not in _table_names(con):
        return
    cols = _table_columns(con, table_name)
    if column_name not in cols:
        con.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table_name, column_name, column_def))


def init_db():
    """Create tables and migrate older schemas (e.g. missing archived column)."""
    with _db_lock:
        con = connect_db()
        try:
            con.executescript(
                """
                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'general',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    archived INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    metadata_json TEXT NOT NULL DEFAULT '{}',
                    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
                CREATE TABLE IF NOT EXISTS memories (
                    id TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'general',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS knowledge_documents (
                    id TEXT PRIMARY KEY,
                    original_name TEXT NOT NULL,
                    extension TEXT NOT NULL,
                    extracted_text TEXT NOT NULL,
                    characters_indexed INTEGER NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            _ensure_column(con, "conversations", "archived", "INTEGER NOT NULL DEFAULT 0")
            _ensure_column(con, "conversations", "category", "TEXT NOT NULL DEFAULT 'general'")
            _ensure_column(con, "messages", "metadata_json", "TEXT NOT NULL DEFAULT '{}'")
            _ensure_column(con, "memories", "kind", "TEXT NOT NULL DEFAULT 'general'")
            con.commit()
        finally:
            con.close()


def db_execute(fn):
    with _db_lock:
        con = connect_db()
        try:
            result = fn(con)
            con.commit()
            return result
        except Exception:
            con.rollback()
            raise
        finally:
            con.close()


_BINOPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
_UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}


def _normalize_expr(text):
    if not text:
        return ""
    expr = text.replace("\r\n", "\n").replace("\r", "\n").split("\n", 1)[0].strip()
    expr = expr.translate(str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789"))
    for a, b in (("×", "*"), ("÷", "/"), ("−", "-"), ("–", "-"), ("—", "-"), ("٫", "."), ("＊", "*"), ("／", "/")):
        expr = expr.replace(a, b)
    expr = re.sub(r"\s+", " ", expr).strip()
    return expr


def _calc_node(node, depth):
    if depth > MAX_CALC_DEPTH:
        raise ValueError("عمق عبارت بیش از حد مجاز است")
    if isinstance(node, ast.Expression):
        return _calc_node(node.body, depth + 1)
    if isinstance(node, ast.Num):
        val = node.n
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise ValueError("عدد نامعتبر")
        return val
    if isinstance(node, ast.Constant):
        val = node.value
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise ValueError("عدد نامعتبر")
        return val
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY:
        return _UNARY[type(node.op)](_calc_node(node.operand, depth + 1))
    if isinstance(node, ast.BinOp) and type(node.op) in _BINOPS:
        left = _calc_node(node.left, depth + 1)
        right = _calc_node(node.right, depth + 1)
        if isinstance(node.op, ast.Pow) and abs(right) > MAX_POW:
            raise ValueError("توان بیش از حد مجاز است")
        value = _BINOPS[type(node.op)](left, right)
        if not isinstance(value, (int, float)) or abs(value) > MAX_CALC_ABS:
            raise ValueError("خروجی بیش از محدوده مجاز است")
        return value
    raise ValueError("عبارت شامل عملگر یا ساختار غیرمجاز است")


def calculator(expression):
    expr = _normalize_expr(expression)
    if not expr or len(expr) > MAX_CALC_LEN:
        raise ValueError("عبارت محاسبه باید متنی و حداکثر ۲۰۰ نویسه باشد")
    tree = ast.parse(expr, mode="eval")
    result = _calc_node(tree, 0)
    return {"expression": expr, "result": result}


def text_stats(text):
    if not isinstance(text, str) or len(text) > MAX_STATS_LEN:
        raise ValueError("متن نامعتبر یا بیش از ۱۰۰ هزار نویسه است")
    words = [x for x in text.split() if x]
    lines = text.splitlines()
    return {
        "characters": len(text),
        "characters_without_spaces": len("".join(text.split())),
        "words": len(words),
        "lines": len(lines) if lines else (1 if text else 0),
    }


def json_validate(text):
    if not isinstance(text, str) or len(text) > MAX_JSON_LEN:
        raise ValueError("متن JSON نامعتبر یا بیش از حد مجاز است")
    try:
        parsed = json.loads(text)
    except ValueError as exc:
        msg = getattr(exc, "msg", str(exc))
        line = getattr(exc, "lineno", None)
        col = getattr(exc, "colno", None)
        return {"valid": False, "error": msg, "line": line, "column": col}
    return {
        "valid": True,
        "type": type(parsed).__name__,
        "normalized": json.dumps(parsed, ensure_ascii=False, indent=2),
    }


SKILLS = {
    "calculator": {
        "name": "ماشین‌حساب امن",
        "description": "محاسبه عبارت عددی بدون eval یا اجرای کد.",
        "input": {"expression": "string"},
        "scope": "compute:local",
        "status": "ready",
    },
    "text_stats": {
        "name": "تحلیل متن",
        "description": "شمارش نویسه، واژه و خط.",
        "input": {"text": "string"},
        "scope": "text:analyze",
        "status": "ready",
    },
    "json_validate": {
        "name": "اعتبارسنج JSON",
        "description": "اعتبارسنجی و قالب‌بندی JSON.",
        "input": {"text": "string"},
        "scope": "data:validate",
        "status": "ready",
    },
}


def run_skill(skill_id, args):
    if not isinstance(args, dict):
        args = {}
    if skill_id == "calculator":
        value = args.get("expression")
        if not isinstance(value, str):
            raise ValueError("عبارت محاسبه باید متنی و حداکثر ۲۰۰ نویسه باشد")
        return calculator(value)
    if skill_id == "text_stats":
        value = args.get("text")
        if not isinstance(value, str):
            raise ValueError("متن نامعتبر یا بیش از ۱۰۰ هزار نویسه است")
        return text_stats(value)
    if skill_id == "json_validate":
        value = args.get("text")
        if not isinstance(value, str):
            raise ValueError("متن JSON نامعتبر یا بیش از حد مجاز است")
        return json_validate(value)
    raise KeyError(skill_id)


def offline_command(message):
    text = (message or "").strip()
    if text.startswith("/calc "):
        try:
            result = run_skill("calculator", {"expression": text[6:].strip()})
            return "نتیجه محاسبه: %s" % result["result"]
        except Exception as exc:
            return "خطا در محاسبه: %s" % exc
    if text.startswith("/stats "):
        try:
            stats = run_skill("text_stats", {"text": text[7:]})
            return "آمار متن: " + "، ".join("%s: %s" % (k, v) for k, v in stats.items())
        except Exception as exc:
            return "خطا در آمار متن: %s" % exc
    if text.startswith("/json "):
        try:
            result = run_skill("json_validate", {"text": text[6:]})
            if result.get("valid"):
                return result.get("normalized") or "JSON معتبر است."
            return "JSON نامعتبر است؛ خط %s، ستون %s: %s" % (
                result.get("line"), result.get("column"), result.get("error"),
            )
        except Exception as exc:
            return "خطا در اعتبارسنجی JSON: %s" % exc
    return None



def offline_reply(message):
    cmd = offline_command(message)
    if cmd is not None:
        return cmd
    return (
        "هسته مستقل آشا (Legacy Lite) فعال است: گفتگوها، حافظه، دانش متنی محدود و مهارت‌های محلی بدون سرویس ابری کار می‌کنند.\n\n"
        "برای اجرای مهارت‌های قطعی در همین گفت‌وگو از این فرمان‌ها استفاده کن:\n"
        "`/calc 25 * (8 + 2)` برای محاسبه، `/stats متن` برای آمار متن و `/json {\"ok\": true}` برای اعتبارسنجی JSON.\n\n"
        "مدل زبانی مولد در این نسخه فقط در صورت پیکربندی موتور خارجی فعال می‌شود.\n"
        "متغیرها: ASHA_ENGINE=openai-compatible ، ASHA_BASE_URL ، ASHA_COMPAT_MODEL ، ASHA_API_KEY (اختیاری)."
    )


# ===================== Optional remote generative engine (stdlib) =====================

def remote_engine_config():
    """Optional OpenAI-compatible endpoint. Secrets stay in env only."""
    kind = (os.environ.get("ASHA_ENGINE") or "offline").strip().lower()
    if kind not in ("openai-compatible", "openai_compatible", "auto", "remote"):
        return None
    base = (os.environ.get("ASHA_BASE_URL") or "").strip().rstrip("/")
    model = (os.environ.get("ASHA_COMPAT_MODEL") or os.environ.get("ASHA_MODEL") or "").strip()
    key = (os.environ.get("ASHA_API_KEY") or "").strip()
    timeout = float(os.environ.get("ASHA_ENGINE_TIMEOUT") or "60")
    allow_remote = (os.environ.get("ASHA_ALLOW_REMOTE") or "0").strip().lower() in ("1", "true", "yes")
    if not base or not model:
        return None
    # basic URL safety
    if not (base.startswith("http://") or base.startswith("https://")):
        return None
    host = base.split("://", 1)[1].split("/", 1)[0].split("@")[-1].split(":")[0].lower()
    local = host in ("127.0.0.1", "localhost", "::1")
    if not local and not allow_remote:
        return None
    return {
        "base_url": base,
        "model": model,
        "api_key": key,
        "timeout": max(5.0, min(timeout, 180.0)),
        "engine_id": "openai-compatible",
        "local": local,
    }


def stream_remote_chat(messages, deep_think=False):
    """Yield text chunks from OpenAI-compatible /chat/completions stream using stdlib only."""
    cfg = remote_engine_config()
    if not cfg:
        return
    import urllib.request
    url = cfg["base_url"] + "/chat/completions"
    payload = {
        "model": cfg["model"],
        "messages": messages,
        "stream": True,
        "temperature": 0.25 if deep_think else 0.65,
    }
    data = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
    if cfg["api_key"]:
        headers["Authorization"] = "Bearer " + cfg["api_key"]
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        resp = urllib.request.urlopen(req, timeout=cfg["timeout"])
    except Exception as exc:
        yield "[خطای موتور خارجی: %s]" % exc
        return
    try:
        while True:
            line = resp.readline()
            if not line:
                break
            try:
                line = line.decode("utf-8", "replace").strip()
            except Exception:
                continue
            if not line:
                continue
            if not line.startswith("data:"):
                continue
            raw = line[5:].strip()
            if raw == "[DONE]":
                break
            try:
                obj = json.loads(raw)
            except Exception:
                continue
            choices = obj.get("choices") or []
            if not choices:
                continue
            delta = choices[0].get("delta") or {}
            content = delta.get("content")
            if content:
                yield content
    finally:
        try:
            resp.close()
        except Exception:
            pass


def load_recent_messages(conversation_id, limit=12):
    def _fn(con):
        rows = con.execute(
            "SELECT role, content FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT ?",
            (conversation_id, int(limit)),
        ).fetchall()
        items = [{"role": r["role"], "content": r["content"]} for r in reversed(list(rows))]
        return items
    try:
        return db_execute(_fn)
    except Exception:
        return []


def ensure_conversation(con, conversation_id, title, category="general"):
    now = utc_now()
    row = con.execute("SELECT id FROM conversations WHERE id=?", (conversation_id,)).fetchone()
    if row is None:
        con.execute(
            "INSERT INTO conversations(id, title, category, created_at, updated_at, archived) VALUES(?,?,?,?,?,0)",
            (conversation_id, (title or "گفتگوی جدید")[:80], category or "general", now, now),
        )
    else:
        con.execute("UPDATE conversations SET updated_at=? WHERE id=?", (now, conversation_id))


def save_message(conversation_id, role, content, category="general", metadata=None):
    def _fn(con):
        ensure_conversation(con, conversation_id, content[:60] if role == "user" else "گفتگوی جدید", category)
        mid = str(uuid.uuid4())
        con.execute(
            "INSERT INTO messages(id, conversation_id, role, content, created_at, metadata_json) VALUES(?,?,?,?,?,?)",
            (mid, conversation_id, role, content, utc_now(), json.dumps(metadata or {}, ensure_ascii=False)),
        )
        return mid
    return db_execute(_fn)


class ThreadingHTTPServer(ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class ASHAHandler(BaseHTTPRequestHandler):
    server_version = "ASHA-LegacyLite/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def _json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_body(self):
        length = int(self.headers.get("Content-Length") or "0")
        if length < 0 or length > MAX_BODY:
            raise ValueError("اندازه بدنه نامعتبر است")
        if length == 0:
            return b""
        data = self.rfile.read(length)
        if len(data) != length:
            raise ValueError("بدنه ناقص دریافت شد")
        return data

    def _read_json(self):
        raw = self._read_body()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8"))

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, POST, PATCH, DELETE, OPTIONS")
        self.end_headers()

    def do_GET(self):
        parsed = urlsplit(self.path)
        path = unquote(parsed.path)
        qs = parse_qs(parsed.query or "")
        try:
            if path in ("/", "/index.html"):
                return self._serve_file(os.path.join(FRONTEND_DIR, "index.html"), "text/html; charset=utf-8")
            if path.startswith("/static/"):
                rel = path[len("/static/"):].replace("\\", "/")
                if ".." in rel.split("/") or rel.startswith("/"):
                    return self._json(403, {"detail": "مسیر غیرمجاز"})
                fpath = os.path.join(STATIC_DIR, rel)
                ctype, _ = mimetypes.guess_type(fpath)
                return self._serve_file(fpath, ctype or "application/octet-stream")

            if path == "/api/v1/health":
                return self._json(200, {
                    "status": "ok",
                    "service": "asha-legacy-lite",
                    "version": VERSION,
                    "database": "sqlite",
                    "engine": (remote_engine_config() or {}).get("engine_id") or "offline-core",
                    "engine_configured": remote_engine_config() is not None,
                    "inference_ready": remote_engine_config() is not None,
                    "inference_probe": "not_applicable_legacy_lite",
                    "timestamp": utc_now(),
                    "notice": "Legacy Lite: مدل مولد فعال نیست.",
                })

            if path == "/api/v1/capabilities":
                return self._json(200, {
                    "chat": {
                        "available": True,
                        "state": ("configured_not_probed" if remote_engine_config() else "offline_tools_only"),
                        "reason": (None if remote_engine_config() else "موتور زبانی پیکربندی نشده؛ هسته محلی و ابزارهای قطعی فعال‌اند."),
                    },
                    "persistent_conversations": {"available": True},
                    "persistent_memory": {"available": True},
                    "knowledge_base": {
                        "available": True,
                        "supported_extensions": sorted(ALLOWED_KNOWLEDGE_EXT),
                        "reason": "فقط TXT/MD/CSV/JSON؛ PDF/DOCX/XLSX غیرفعال است.",
                    },
                    "agent_workflows": {
                        "available": False,
                        "reason": "در Legacy Lite پیاده‌سازی و آزمون نشده است.",
                    },
                    "skills": {"available": True, "items": list(SKILLS.keys())},
                    "local_engine": {"available": bool(remote_engine_config() and remote_engine_config().get("local")), "reason": None if remote_engine_config() else "موتور خارجی پیکربندی نشده است."},
                    "image_generation": {"available": False, "reason": "موتور تصویر افزوده نشده است."},
                    "video_generation": {"available": False, "reason": "موتور ویدئو افزوده نشده است."},
                    "audio_generation": {"available": False, "reason": "موتور صوت افزوده نشده است."},
                    "voice_input": {"available": False, "reason": "تشخیص گفتار افزوده نشده است."},
                    "authentication": {"available": False, "reason": "نسخه محلی تک‌کاربره است."},
                    "billing": {"available": False, "reason": "پرداخت افزوده نشده است."},
                })

            if path in ("/api/v1/engines", "/api/v1/models"):
                items = [{
                    "id": "offline-core",
                    "label": "Offline Core (Legacy Lite)",
                    "provider_type": "offline",
                    "local": True,
                    "configured": True,
                }]
                cfg = remote_engine_config()
                active = "offline-core"
                if cfg:
                    items.append({
                        "id": cfg["engine_id"],
                        "label": "OpenAI-compatible (%s)" % cfg["model"],
                        "provider_type": "openai-compatible",
                        "local": cfg.get("local", False),
                        "configured": True,
                    })
                    active = cfg["engine_id"]
                return self._json(200, {
                    "active": active,
                    "policy": "legacy-lite",
                    "items": items,
                })

            if path == "/api/v1/system/resources":
                return self._json(200, {
                    "profile": "legacy-lite",
                    "cpu_cores": os.cpu_count() or 1,
                    "available_memory_mb": None,
                    "context_message_limit": 12,
                })

            if path == "/api/v1/skills":
                items = []
                for key, value in SKILLS.items():
                    item = {"id": key}
                    item.update(value)
                    items.append(item)
                return self._json(200, {"items": items})

            if path == "/api/v1/conversations":
                def _list(con):
                    rows = con.execute(
                        "SELECT id, title, category, created_at, updated_at, archived "
                        "FROM conversations WHERE archived=0 ORDER BY updated_at DESC LIMIT 100"
                    ).fetchall()
                    return [dict(r) for r in rows]
                return self._json(200, {"items": db_execute(_list)})

            m = re.match(r"^/api/v1/conversations/([^/]+)/messages$", path)
            if m:
                cid = m.group(1)
                def _msgs(con):
                    rows = con.execute(
                        "SELECT id, role, content, created_at FROM messages "
                        "WHERE conversation_id=? ORDER BY created_at ASC",
                        (cid,),
                    ).fetchall()
                    return [dict(r) for r in rows]
                return self._json(200, {"items": db_execute(_msgs)})

            if path == "/api/v1/memories":
                def _mem(con):
                    rows = con.execute(
                        "SELECT id, content, kind, created_at FROM memories ORDER BY created_at DESC LIMIT 200"
                    ).fetchall()
                    return [dict(r) for r in rows]
                return self._json(200, {"items": db_execute(_mem)})

            if path == "/api/v1/knowledge/documents":
                def _docs(con):
                    rows = con.execute(
                        "SELECT id, original_name, extension, characters_indexed, created_at "
                        "FROM knowledge_documents ORDER BY created_at DESC LIMIT 200"
                    ).fetchall()
                    return [dict(r) for r in rows]
                return self._json(200, {"items": db_execute(_docs)})

            if path == "/api/v1/knowledge/search":
                q = (qs.get("q") or [""])[0].strip()
                if not q:
                    return self._json(200, {"items": []})
                terms = [t for t in re.findall(r"[\w\u0600-\u06FF]{2,}", q, flags=re.UNICODE)]
                if not terms:
                    return self._json(200, {"items": []})
                def _search(con):
                    rows = con.execute(
                        "SELECT id, original_name, extension, extracted_text, characters_indexed, created_at "
                        "FROM knowledge_documents ORDER BY created_at DESC LIMIT 200"
                    ).fetchall()
                    hits = []
                    for r in rows:
                        text = r["extracted_text"] or ""
                        score = sum(1 for t in terms if t.lower() in text.lower())
                        if score <= 0:
                            continue
                        low = text.lower()
                        pos = min((low.find(t.lower()) for t in terms if t.lower() in low), default=0)
                        start = max(0, pos - 40)
                        snippet = text[start:start + 160]
                        hits.append({
                            "id": r["id"],
                            "original_name": r["original_name"],
                            "extension": r["extension"],
                            "snippet": snippet,
                            "score": score,
                        })
                    hits.sort(key=lambda x: -x["score"])
                    return hits[:20]
                return self._json(200, {"items": db_execute(_search)})

            if path == "/api/v1/agents/plans":
                return self._json(200, {"items": [], "available": False, "reason": "Agent در Legacy Lite غیرفعال است."})

            if path == "/api/v1/account/export":
                def _export(con):
                    conv = [dict(r) for r in con.execute("SELECT * FROM conversations").fetchall()]
                    msgs = [dict(r) for r in con.execute("SELECT * FROM messages").fetchall()]
                    mems = [dict(r) for r in con.execute("SELECT * FROM memories").fetchall()]
                    docs = [dict(r) for r in con.execute(
                        "SELECT id, original_name, extension, characters_indexed, created_at FROM knowledge_documents"
                    ).fetchall()]
                    return {
                        "exported_at": utc_now(),
                        "version": VERSION,
                        "conversations": conv,
                        "messages": msgs,
                        "memories": mems,
                        "knowledge_documents": docs,
                    }
                return self._json(200, db_execute(_export))

            return self._json(404, {"detail": "مسیر پیدا نشد"})
        except Exception as exc:
            traceback.print_exc()
            return self._json(500, {"detail": "خطای داخلی: %s" % exc})

    def do_POST(self):
        parsed = urlsplit(self.path)
        path = unquote(parsed.path)
        try:
            if path == "/chat/stream":
                payload = self._read_json()
                return self._handle_chat_stream(payload)

            if path == "/api/v1/conversations":
                payload = self._read_json()
                cid = str(uuid.uuid4())
                title = (payload.get("title") or "گفتگوی جدید")[:80]
                category = payload.get("category") or "general"
                def _create(con):
                    ensure_conversation(con, cid, title, category)
                    return {"id": cid, "title": title, "category": category}
                return self._json(200, db_execute(_create))

            if path == "/api/v1/memories":
                payload = self._read_json()
                content = (payload.get("content") or "").strip()
                if not content:
                    return self._json(400, {"detail": "content لازم است"})
                kind = payload.get("kind") or "general"
                mid = str(uuid.uuid4())
                def _ins(con):
                    con.execute(
                        "INSERT INTO memories(id, content, kind, created_at) VALUES(?,?,?,?)",
                        (mid, content, kind, utc_now()),
                    )
                    return {"id": mid, "content": content, "kind": kind, "created_at": utc_now()}
                return self._json(200, db_execute(_ins))

            m = re.match(r"^/api/v1/skills/([^/]+)/run$", path)
            if m:
                skill_id = m.group(1)
                payload = self._read_json()
                args = payload.get("args") if isinstance(payload.get("args"), dict) else payload
                try:
                    result = run_skill(skill_id, args or {})
                except KeyError:
                    return self._json(404, {"detail": "مهارت پیدا نشد"})
                except (ValueError, ZeroDivisionError, OverflowError) as exc:
                    return self._json(422, {"detail": str(exc)})
                return self._json(200, {"skill_id": skill_id, "result": result})

            if path == "/api/v1/skills/calculator":
                payload = self._read_json()
                args = payload.get("args") if isinstance(payload.get("args"), dict) else payload
                try:
                    result = run_skill("calculator", args or {})
                except (ValueError, ZeroDivisionError, OverflowError) as exc:
                    return self._json(422, {"detail": str(exc)})
                return self._json(200, {"skill_id": "calculator", "result": result})

            if path == "/api/v1/knowledge/documents":
                return self._handle_knowledge_upload()

            if path == "/api/v1/agents/plans":
                return self._json(501, {"detail": "Agent workflows در Legacy Lite پیاده‌سازی نشده است."})

            if re.match(r"^/api/v1/agents/plans/[^/]+/(approve|execute)$", path):
                return self._json(501, {"detail": "Agent workflows در Legacy Lite پیاده‌سازی نشده است."})

            return self._json(404, {"detail": "مسیر پیدا نشد"})
        except ValueError as exc:
            return self._json(400, {"detail": str(exc)})
        except Exception as exc:
            traceback.print_exc()
            return self._json(500, {"detail": "خطای داخلی: %s" % exc})

    def do_PATCH(self):
        parsed = urlsplit(self.path)
        path = unquote(parsed.path)
        try:
            m = re.match(r"^/api/v1/conversations/([^/]+)$", path)
            if not m:
                return self._json(404, {"detail": "مسیر پیدا نشد"})
            cid = m.group(1)
            payload = self._read_json()
            title = (payload.get("title") or "").strip()
            if not title:
                return self._json(400, {"detail": "title لازم است"})
            def _patch(con):
                cur = con.execute(
                    "UPDATE conversations SET title=?, updated_at=? WHERE id=? AND archived=0",
                    (title[:80], utc_now(), cid),
                )
                if cur.rowcount == 0:
                    return None
                return {"id": cid, "title": title[:80]}
            result = db_execute(_patch)
            if result is None:
                return self._json(404, {"detail": "گفتگو پیدا نشد"})
            return self._json(200, result)
        except Exception as exc:
            traceback.print_exc()
            return self._json(500, {"detail": "خطای داخلی: %s" % exc})

    def do_DELETE(self):
        parsed = urlsplit(self.path)
        path = unquote(parsed.path)
        try:
            m = re.match(r"^/api/v1/conversations/([^/]+)$", path)
            if m:
                cid = m.group(1)
                def _del_c(con):
                    con.execute("DELETE FROM messages WHERE conversation_id=?", (cid,))
                    con.execute("DELETE FROM conversations WHERE id=?", (cid,))
                    return {"ok": True}
                return self._json(200, db_execute(_del_c))

            m = re.match(r"^/api/v1/memories/([^/]+)$", path)
            if m:
                mid = m.group(1)
                def _del_m(con):
                    con.execute("DELETE FROM memories WHERE id=?", (mid,))
                    return {"ok": True}
                return self._json(200, db_execute(_del_m))

            m = re.match(r"^/api/v1/knowledge/documents/([^/]+)$", path)
            if m:
                did = m.group(1)
                def _del_d(con):
                    con.execute("DELETE FROM knowledge_documents WHERE id=?", (did,))
                    return {"ok": True}
                return self._json(200, db_execute(_del_d))

            m = re.match(r"^/api/v1/agents/plans/([^/]+)$", path)
            if m:
                return self._json(501, {"detail": "Agent workflows در Legacy Lite پیاده‌سازی نشده است."})

            if path == "/api/v1/account/data":
                confirm = self.headers.get("X-ASHA-Confirm-Delete") or ""
                if confirm != "DELETE-MY-DATA":
                    return self._json(400, {"detail": "هدر تأیید حذف لازم است"})
                def _wipe(con):
                    con.execute("DELETE FROM messages")
                    con.execute("DELETE FROM conversations")
                    con.execute("DELETE FROM memories")
                    con.execute("DELETE FROM knowledge_documents")
                    return {"ok": True, "deleted_at": utc_now()}
                return self._json(200, db_execute(_wipe))

            return self._json(404, {"detail": "مسیر پیدا نشد"})
        except Exception as exc:
            traceback.print_exc()
            return self._json(500, {"detail": "خطای داخلی: %s" % exc})

    def _handle_chat_stream(self, payload):
        message = (payload.get("message") or "").strip()
        conversation_id = payload.get("conversation_id") or str(uuid.uuid4())
        category = payload.get("category") or "general"
        deep_think = bool(payload.get("deep_think"))

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()

        def emit(obj):
            line = "data: " + json.dumps(obj, ensure_ascii=False) + "\n\n"
            self.wfile.write(line.encode("utf-8"))
            self.wfile.flush()

        try:
            if message:
                save_message(conversation_id, "user", message, category)

            local_cmd = offline_command(message) if message else None
            cfg = remote_engine_config()
            engine_id = cfg["engine_id"] if (cfg and local_cmd is None) else "offline-core"

            emit({
                "conversation_id": conversation_id,
                "meta": True,
                "engine_id": engine_id,
                "task_class": "skill" if local_cmd is not None else ("remote_chat" if cfg and local_cmd is None else "offline_tool"),
                "resource_profile": "legacy-lite",
                "context_limit": 12,
                "knowledge_sources": [],
            })

            pieces = []
            if local_cmd is not None:
                reply = local_cmd
                emit({"content": reply})
                pieces.append(reply)
            elif cfg is not None and message:
                system = (
                    "تو آشا (ASHA) هستی؛ دستیار دقیق و صادق. به زبان کاربر پاسخ بده. "
                    "اگر ابزاری اجرا نکرده‌ای ادعا نکن."
                )
                history = load_recent_messages(conversation_id, 12)
                messages = [{"role": "system", "content": system}]
                for h in history:
                    if h.get("role") in ("user", "assistant") and h.get("content"):
                        messages.append({"role": h["role"], "content": h["content"]})
                if not history or history[-1].get("content") != message:
                    messages.append({"role": "user", "content": message})
                try:
                    for chunk in stream_remote_chat(messages, deep_think=deep_think):
                        pieces.append(chunk)
                        emit({"content": chunk})
                except Exception as exc:
                    err = "خطای موتور خارجی: %s" % exc
                    pieces.append(err)
                    emit({"content": err})
                if not pieces:
                    fallback = offline_reply(message)
                    pieces.append(fallback)
                    emit({"content": fallback})
            else:
                reply = offline_reply(message)
                emit({"content": reply})
                pieces.append(reply)

            full = "".join(pieces).strip()
            if full:
                save_message(conversation_id, "assistant", full, category, {"engine": engine_id})

            emit({"done": True})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            try:
                emit({"error": str(exc), "done": True})
            except Exception:
                pass


    def _handle_knowledge_upload(self):
        content_type = self.headers.get("Content-Type") or ""
        if "multipart/form-data" not in content_type:
            return self._json(400, {"detail": "multipart/form-data لازم است"})
        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0 or length > MAX_BODY:
            return self._json(400, {"detail": "اندازه فایل نامعتبر است"})
        environ = {
            "REQUEST_METHOD": "POST",
            "CONTENT_TYPE": content_type,
            "CONTENT_LENGTH": str(length),
        }
        form = cgi.FieldStorage(fp=self.rfile, headers=self.headers, environ=environ, keep_blank_values=True)
        if "file" not in form:
            return self._json(400, {"detail": "فیلد file لازم است"})
        fileitem = form["file"]
        if not getattr(fileitem, "file", None):
            return self._json(400, {"detail": "فایل نامعتبر است"})
        filename = os.path.basename(fileitem.filename or "upload.txt")
        ext = os.path.splitext(filename)[1].lower()
        if ext not in ALLOWED_KNOWLEDGE_EXT:
            return self._json(400, {
                "detail": "پسوند پشتیبانی نمی‌شود. فقط TXT/MD/CSV/JSON. PDF/DOCX/XLSX در Legacy Lite غیرفعال است.",
            })
        raw = fileitem.file.read(MAX_BODY + 1)
        if len(raw) > MAX_BODY:
            return self._json(400, {"detail": "فایل بیش از حد بزرگ است"})
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("latin-1", errors="replace")
        text = text[:MAX_KNOWLEDGE_TEXT]
        did = str(uuid.uuid4())
        def _ins(con):
            con.execute(
                "INSERT INTO knowledge_documents(id, original_name, extension, extracted_text, characters_indexed, created_at) "
                "VALUES(?,?,?,?,?,?)",
                (did, filename, ext, text, len(text), utc_now()),
            )
            return {
                "id": did,
                "original_name": filename,
                "extension": ext,
                "characters_indexed": len(text),
                "created_at": utc_now(),
            }
        return self._json(200, db_execute(_ins))

    def _serve_file(self, fpath, content_type):
        if not os.path.isfile(fpath):
            return self._json(404, {"detail": "فایل پیدا نشد"})
        with open(fpath, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8") if hasattr(sys.stdout, "reconfigure") else None
    except Exception:
        pass
    print("[ASHA] init database...", flush=True)
    init_db()
    index_path = os.path.join(FRONTEND_DIR, "index.html")
    if not os.path.isfile(index_path):
        print("[ERROR] frontend/index.html missing: %s" % index_path, flush=True)
        sys.exit(1)
    print("[ASHA] frontend OK: %s" % index_path, flush=True)
    try:
        server = ThreadingHTTPServer((HOST, PORT), ASHAHandler)
    except OSError as exc:
        print("[ERROR] cannot bind %s:%s -> %s" % (HOST, PORT, exc), flush=True)
        print("Port may be in use. Close other ASHA windows and retry.", flush=True)
        sys.exit(1)
    print("=" * 56, flush=True)
    print("  ASHA Legacy Lite  v%s" % VERSION, flush=True)
    print("  OPEN THIS IN BROWSER:", flush=True)
    print("  http://%s:%s/" % (HOST, PORT), flush=True)
    print("  Health: /api/v1/health", flush=True)
    print("  Python: %s" % sys.version.split()[0], flush=True)
    print("  Data:   %s" % DATA_DIR, flush=True)
    print("=" * 56, flush=True)
    print("Keep this window OPEN. Closing it stops the server.", flush=True)
    print("No generative model in this build.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.", flush=True)
        server.shutdown()


if __name__ == "__main__":
    main()
