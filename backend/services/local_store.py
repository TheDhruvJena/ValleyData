"""
Local JSON file storage for projects (no Firebase).

Default directory: <repo>/data/valleydata/<uid>/<project_id>.json
Override with VALLEYDATA_DATA_DIR.
"""
from __future__ import annotations

import base64
import json
import os
import tempfile
from pathlib import Path

TMP_BASE = Path(tempfile.gettempdir()) / "valleydata"


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _data_root() -> Path:
    env = os.environ.get("VALLEYDATA_DATA_DIR")
    if env:
        return Path(env).expanduser()
    return _repo_root() / "data" / "valleydata"


def _user_dir(uid: str) -> Path:
    d = _data_root() / uid
    d.mkdir(parents=True, exist_ok=True)
    return d


def _project_path(uid: str, project_id: str) -> Path:
    return _user_dir(uid) / f"{project_id}.json"


def _read_json(path: Path) -> dict | None:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, indent=2, default=str), encoding="utf-8")
    tmp.replace(path)


def get_project(uid: str, project_id: str) -> dict | None:
    data = _read_json(_project_path(uid, project_id))
    if data is None:
        return None
    data.setdefault("id", project_id)
    return data


def save_project(uid: str, project_id: str, data: dict) -> None:
    path = _project_path(uid, project_id)
    existing = _read_json(path) or {}
    merged = {**existing, **data, "id": project_id}
    _write_json(path, merged)


def list_projects(uid: str) -> list[dict]:
    root = _user_dir(uid)
    out: list[dict] = []
    for p in sorted(root.glob("*.json")):
        if p.name.endswith(".tmp"):
            continue
        data = _read_json(p)
        if data is None:
            continue
        pid = p.stem
        data.setdefault("id", pid)
        out.append(data)
    return out


def delete_project(uid: str, project_id: str) -> bool:
    path = _project_path(uid, project_id)
    if not path.is_file():
        return False
    try:
        path.unlink()
    except OSError:
        return False
    # Kernel CSV scratch
    scratch = TMP_BASE / project_id
    if scratch.is_dir():
        try:
            import shutil

            shutil.rmtree(scratch, ignore_errors=True)
        except Exception:
            pass
    return True


def save_cells(uid: str, project_id: str, cells: list[dict]) -> None:
    save_project(uid, project_id, {"cells": cells})


def save_graphs(uid: str, project_id: str, graphs: list[dict]) -> None:
    save_project(uid, project_id, {"graphs": graphs})


def restore_csv_to_tmp(uid: str, project_id: str) -> Path | None:
    project = get_project(uid, project_id)
    if not project:
        return None
    csv_b64 = project.get("dataCsvB64")
    if not csv_b64:
        return None
    project_tmp = TMP_BASE / project_id
    project_tmp.mkdir(parents=True, exist_ok=True)
    local_path = project_tmp / "data.csv"
    local_path.write_bytes(base64.b64decode(csv_b64))
    return local_path


def append_chat_message(uid: str, project_id: str, message: dict) -> None:
    path = _project_path(uid, project_id)
    data = _read_json(path) or {"id": project_id}
    hist = list(data.get("chatHistory") or [])
    hist.append(message)
    data["chatHistory"] = hist
    _write_json(path, data)
