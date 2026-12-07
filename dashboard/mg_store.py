"""Audit store: $HERMES_HOME/mergeable/audits.db, one row per `<ref>@<sha>` (D61).

The hooks the audit layer (mg_audit) uses are `put_audit`, `set_state` and `needing_audit`. The database
is created on the first write; a read before that sees an empty store. Each row also carries the bump key
(mg_rules.bump_key): a finished audit of the same bump still counts after Renovate rebases the MR or
reopens it as a new MR in the same project, so only a changed package, update type or range leaves the
old row behind as a `stale` audit.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import urllib.parse
from pathlib import Path

import mg_rules

STATES = ("queued", "running", "done", "error")
INTERRUPTED = "interrupted by a restart"
_LOCK = threading.Lock()
_SWEPT: set[str] = set()
SCHEMA = (
    "create table if not exists audits ("
    " ref text not null, sha text not null, state text not null, audit text, error text, updated_at real not null,"
    " bump text, primary key (ref, sha))"
)


def store_dir(home: Path) -> Path:
    return Path(home) / "mergeable"


def db_path(home: Path) -> Path:
    return store_dir(home) / "audits.db"


def _read_conn(home: Path) -> sqlite3.Connection | None:
    path = db_path(home)
    if not path.exists():
        return None
    return sqlite3.connect("file:" + urllib.parse.quote(str(path)) + "?mode=ro", uri=True, timeout=5.0)


def _write_conn(home: Path) -> sqlite3.Connection:
    directory = store_dir(home)
    directory.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path(home), timeout=10.0)
    conn.execute(SCHEMA)
    if "bump" not in {row[1] for row in conn.execute("pragma table_info(audits)")}:
        conn.execute("alter table audits add column bump text")
    return conn


def read_all(home: Path) -> dict[str, list[dict]]:
    """ref -> rows (newest first): {sha, state, audit, error, updated_at, bump}."""
    conn = _read_conn(home)
    if conn is None:
        return {}
    try:
        columns = {row[1] for row in conn.execute("pragma table_info(audits)")}
        bump = "bump" if "bump" in columns else "null"
        rows = conn.execute(f"select ref, sha, state, audit, error, updated_at, {bump} from audits order by updated_at desc").fetchall()
    except sqlite3.OperationalError:
        return {}
    finally:
        conn.close()
    out: dict[str, list[dict]] = {}
    for ref, sha, state, audit, error, updated, key in rows:
        out.setdefault(ref, []).append({
            "sha": sha, "state": state, "audit": json.loads(audit) if audit else None, "error": error, "updated_at": updated,
            "bump": key,
        })
    return out


def _same_bump(row: dict, item: dict) -> bool:
    """A finished audit that rated the item's current bump, whatever head sha it was made on.

    Rows from before the bump column count when their `releases_read` names the item's target version.
    """
    if row["state"] != "done" or not row["audit"]:
        return False
    key = mg_rules.bump_key(item.get("renovate"))
    if row["bump"] is not None:
        return key is not None and row["bump"] == key
    to = str((item.get("renovate") or {}).get("to") or "").lstrip("v")
    read = row["audit"].get("releases_read")
    return bool(to) and isinstance(read, list) and to in {str(x).lstrip("v") for x in read}


def _project_of(ref: str) -> str:
    return ref.rsplit("!", 1)[0]


def _current(stored: dict[str, list[dict]], item: dict) -> dict | None:
    """The row for the item's head sha, else a finished audit of the same bump: on this MR (a Renovate
    rebase), then on another MR of the same project (Renovate closed and reopened it). The second needs
    a stored bump key, since a legacy row's version match does not name the package."""
    rows = stored.get(item["ref"], [])
    exact = next((r for r in rows if r["sha"] == item["sha"]), None)
    if exact is not None and exact["state"] != "error":
        return exact
    found = next((r for r in rows if _same_bump(r, item)), None)
    if found is None:
        key, project = mg_rules.bump_key(item.get("renovate")), _project_of(item["ref"])
        found = max(
            (r for ref, other in stored.items() if ref != item["ref"] and _project_of(ref) == project
             for r in other if r["bump"] == key and _same_bump(r, item)),
            key=lambda r: r["updated_at"], default=None,
        )
    return found or exact


def auditable(item: dict) -> bool:
    return item["owner"] == "renovate" and mg_rules.bump_key(item.get("renovate")) is not None


def attach(home: Path, items: list[dict]) -> None:
    """Fill `audit` and `audit_state` on every item from the store; `unauditable` when no package was parsed."""
    stored = read_all(home)
    for item in items:
        item["audit"], item["audit_state"] = None, "none"
        if item["owner"] != "renovate":
            continue
        if not auditable(item):
            item["audit_state"] = "unauditable"
            continue
        rows = stored.get(item["ref"], [])
        current = _current(stored, item)
        if current is not None:
            item["audit"], item["audit_state"] = current["audit"], current["state"]
            if current["state"] in ("queued", "running", "error") and current["audit"] is None:
                older = next((r for r in rows if r["audit"] and r["state"] == "done"), None)
                item["audit"] = older["audit"] if older else None
            continue
        older = next((r for r in rows if r["audit"]), None)
        if older is not None:
            item["audit"], item["audit_state"] = older["audit"], "stale"


def put_audit(home: Path, ref: str, sha: str, audit: dict, bump: str | None = None) -> None:
    """Store a finished audit for `ref@sha` (state done) and the bump it rated. `sha` and `audited_at` are set on the stored copy."""
    if not isinstance(audit, dict):
        raise TypeError("audit must be a dict")
    stored = dict(audit, sha=sha)
    stored.setdefault("audited_at", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    with _LOCK:
        conn = _write_conn(home)
        try:
            conn.execute(
                "insert into audits (ref, sha, state, audit, error, updated_at, bump) values (?, ?, 'done', ?, null, ?, ?) "
                "on conflict (ref, sha) do update set state='done', audit=excluded.audit, error=null, updated_at=excluded.updated_at,"
                " bump=excluded.bump",
                (ref, sha, json.dumps(stored, ensure_ascii=False), time.time(), bump),
            )
            conn.commit()
        finally:
            conn.close()


def set_state(home: Path, ref: str, sha: str, state: str, error: str | None = None) -> None:
    """Mark `ref@sha` queued, running or error; an existing audit text stays so the old rating stays visible."""
    if state not in STATES or state == "done":
        raise ValueError(f"state must be one of queued, running, error (done goes through put_audit): {state!r}")
    with _LOCK:
        conn = _write_conn(home)
        try:
            conn.execute(
                "insert into audits (ref, sha, state, audit, error, updated_at) values (?, ?, ?, null, ?, ?) "
                "on conflict (ref, sha) do update set state=excluded.state, error=excluded.error, updated_at=excluded.updated_at",
                (ref, sha, state, error, time.time()),
            )
            conn.commit()
        finally:
            conn.close()


def sweep_interrupted(home: Path) -> int:
    """Once per backend start and home: queued or running rows left by a dead process become error rows."""
    key = str(home)
    with _LOCK:
        if key in _SWEPT:
            return 0
        _SWEPT.add(key)
    if not db_path(home).exists():
        return 0
    with _LOCK:
        conn = _write_conn(home)
        try:
            cur = conn.execute(
                "update audits set state='error', error=?, updated_at=? where state in ('queued', 'running')",
                (INTERRUPTED, time.time()),
            )
            conn.commit()
            return cur.rowcount
        finally:
            conn.close()


def forget_sweeps() -> None:
    """Tests and `service.reset()`: the next collect counts as the first after a start."""
    with _LOCK:
        _SWEPT.clear()


def needing_audit(home: Path, items: list[dict], force: bool = False) -> list[dict]:
    """Auditable Renovate items with no finished audit of their bump and none queued or running for their head.

    `error` rows are retried only when `force` is set, so a failing model call does not loop on every refresh.
    With `force` a finished audit counts as needing one again.
    """
    stored = read_all(home)
    out = []
    for item in items:
        if not auditable(item) or item["draft"]:
            continue
        row = _current(stored, item)
        state = row["state"] if row else "none"
        if state in ("queued", "running"):
            continue
        if state == "done" and not force:
            continue
        if state == "error" and not force:
            continue
        out.append(item)
    return out