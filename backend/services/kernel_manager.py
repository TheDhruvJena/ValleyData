"""
Manages a pool of Jupyter kernels — one per project.

Each kernel runs as a separate OS process (via ipykernel).
This module provides async wrappers around the synchronous jupyter_client API
by running blocking calls in a thread executor.
"""
import asyncio
import json
import os
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import AsyncGenerator

# Force ZMQ to use IPv4 and set linger to 0 to avoid hanging on close
os.environ.setdefault("ZMQ_IPV6", "0")

from jupyter_client import KernelManager
from jupyter_client.client import KernelClient

# project_id -> { "manager": KernelManager, "client": KernelClient, "last_active": float, "executor": ThreadPoolExecutor }
_kernels: dict[str, dict] = {}
# Maps Jupyter parent execute msg_id -> notebook cell_id (for server-side execute without WS)
_parent_to_cell: dict[str, dict[str, str]] = {}
_lock = asyncio.Lock()
_executor = ThreadPoolExecutor(max_workers=8)  # for non-kernel work

IDLE_TIMEOUT_SECONDS = 30 * 60  # 30 minutes


async def _run_in_executor(fn, *args):
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_executor, fn, *args)


async def get_or_start_kernel(project_id: str) -> KernelClient:
    """Return existing kernel client or start a new one."""
    async with _lock:
        if project_id in _kernels:
            # Verify the kernel process is actually alive
            km: KernelManager = _kernels[project_id]["manager"]
            if not km.is_alive():
                print(f"[kernel_manager] Kernel for {project_id} is dead, restarting")
                await _shutdown_kernel_locked(project_id)
            else:
                _kernels[project_id]["last_active"] = time.time()
                return _kernels[project_id]["client"]
        return await _start_kernel_locked(project_id)


async def _start_kernel_locked(project_id: str) -> KernelClient:
    """Must be called while holding _lock."""
    km = KernelManager(kernel_name="python3")
    # Force IPv4 TCP to avoid ZMQ "Bad address" crashes on macOS
    km.ip = "127.0.0.1"
    km.transport = "tcp"

    def _start():
        km.start_kernel()

    try:
        await _run_in_executor(_start)
    except Exception as e:
        print(f"[kernel_manager] Failed to start kernel for {project_id}: {e}")
        raise

    client: KernelClient = km.client()

    def _connect():
        client.start_channels()
        client.wait_for_ready(timeout=30)

    # Each kernel gets its own single-thread executor to prevent concurrent
    # ZMQ socket access, which causes native "Bad address" crashes on macOS.
    kernel_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix=f"kernel-{project_id[:8]}")

    try:
        await asyncio.get_running_loop().run_in_executor(kernel_executor, _connect)
    except Exception as e:
        print(f"[kernel_manager] Kernel started but failed to connect for {project_id}: {e}")
        kernel_executor.shutdown(wait=False)
        try:
            km.shutdown_kernel(now=True)
        except Exception:
            pass
        raise

    _kernels[project_id] = {
        "manager": km,
        "client": client,
        "last_active": time.time(),
        "executor": kernel_executor,
    }
    return client


async def restart_kernel(project_id: str) -> KernelClient:
    """Kill existing kernel and start fresh."""
    async with _lock:
        await _shutdown_kernel_locked(project_id)
        return await _start_kernel_locked(project_id)


async def shutdown_kernel(project_id: str):
    async with _lock:
        await _shutdown_kernel_locked(project_id)


async def _shutdown_kernel_locked(project_id: str):
    if project_id not in _kernels:
        return
    _parent_to_cell.pop(project_id, None)
    entry = _kernels.pop(project_id)
    client: KernelClient = entry["client"]
    km: KernelManager = entry["manager"]
    executor: ThreadPoolExecutor | None = entry.get("executor")

    def _stop():
        try:
            client.stop_channels()
        except Exception:
            pass
        try:
            km.shutdown_kernel(now=True)
        except Exception:
            pass

    await _run_in_executor(_stop)

    if executor:
        executor.shutdown(wait=False)


def _get_kernel_executor(project_id: str) -> ThreadPoolExecutor:
    """Get the per-kernel single-thread executor."""
    if project_id in _kernels and "executor" in _kernels[project_id]:
        return _kernels[project_id]["executor"]
    return _executor  # fallback


async def execute_code(project_id: str, code: str, cell_id: str = "") -> str:
    """Send execute_request to kernel, return msg_id."""
    client = await get_or_start_kernel(project_id)
    _kernels[project_id]["last_active"] = time.time()
    executor = _get_kernel_executor(project_id)

    def _exec():
        return client.execute(code)

    msg_id: str = await asyncio.get_running_loop().run_in_executor(executor, _exec)
    if cell_id:
        _parent_to_cell.setdefault(project_id, {})[msg_id] = cell_id
    return msg_id


import base64 as _b64
import struct as _struct

_BDATA_DTYPE_MAP = {
    'i1': ('b', 1), 'i2': ('h', 2), 'i4': ('i', 4), 'i8': ('q', 8),
    'u1': ('B', 1), 'u2': ('H', 2), 'u4': ('I', 4), 'u8': ('Q', 8),
    'f4': ('f', 4), 'f8': ('d', 8),
}


import math as _math


def _fix_plotly_spec(obj):
    """Recursively convert Plotly's compact {dtype, bdata} arrays to plain lists
    and sanitize NaN/Inf values to None (JSON-safe).

    Newer plotly-python versions serialise numpy arrays as binary blobs;
    Plotly.js in the browser doesn't understand that format.
    """
    if isinstance(obj, dict):
        if 'bdata' in obj and 'dtype' in obj and len(obj) <= 3:
            dtype = obj['dtype']
            if dtype in _BDATA_DTYPE_MAP:
                fmt, size = _BDATA_DTYPE_MAP[dtype]
                raw = _b64.b64decode(obj['bdata'])
                n = len(raw) // size
                vals = list(_struct.unpack(f'{n}{fmt}', raw))
                return [None if (isinstance(v, float) and (_math.isnan(v) or _math.isinf(v))) else v for v in vals]
        return {k: _fix_plotly_spec(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [_fix_plotly_spec(i) for i in obj]
    elif isinstance(obj, float) and (_math.isnan(obj) or _math.isinf(obj)):
        return None
    return obj


def _plotly_title_from_spec(plotly_dict: dict) -> str:
    layout = plotly_dict.get("layout") or {}
    lt = layout.get("title")
    if isinstance(lt, str):
        return lt
    if isinstance(lt, dict) and lt.get("text"):
        return str(lt["text"])
    return "Graph"


async def execute_code_blocking_collect_graphs(
    project_id: str, code: str, cell_id: str
) -> list[dict]:
    """
    Run code and drain IOPub until idle. Collect Plotly display_data payloads
    for persistence (pipeline has no browser WebSocket).
    Returns list of {id, title, spec} compatible with frontend / Firestore.
    """
    client = await get_or_start_kernel(project_id)
    _kernels[project_id]["last_active"] = time.time()
    executor = _get_kernel_executor(project_id)

    def _exec():
        return client.execute(code)

    parent_msg_id: str = await asyncio.get_running_loop().run_in_executor(executor, _exec)
    if cell_id:
        _parent_to_cell.setdefault(project_id, {})[parent_msg_id] = cell_id

    def _drain() -> list[dict]:
        graphs: list[dict] = []
        n = 0
        while n < 10000:
            n += 1
            try:
                m = client.get_iopub_msg(timeout=120)
            except Exception:
                continue
            ph = m.get("parent_header") or {}
            if ph.get("msg_id") != parent_msg_id:
                continue
            mt = m.get("msg_type")
            if mt == "display_data":
                data = (m.get("content") or {}).get("data") or {}
                plotly = data.get("application/vnd.plotly.v1+json")
                if plotly and isinstance(plotly, dict):
                    plotly = _fix_plotly_spec(plotly)
                    graphs.append({
                        "id": cell_id,
                        "title": _plotly_title_from_spec(plotly),
                        "spec": plotly,
                    })
            if mt == "status" and (m.get("content") or {}).get("execution_state") == "idle":
                return graphs
        return graphs

    return await asyncio.get_running_loop().run_in_executor(executor, _drain)


async def stream_kernel_output(project_id: str) -> AsyncGenerator[dict, None]:
    """
    Async generator that yields IOPub messages from the kernel.
    Runs indefinitely until the caller breaks or the kernel is gone.
    Forward all message types to the caller (they decide what to show).
    """
    consecutive_errors = 0
    while True:
        if project_id not in _kernels:
            yield {"msg_type": "kernel_dead", "content": {}, "resolved_cell_id": ""}
            return

        try:
            client: KernelClient = _kernels[project_id]["client"]
        except (KeyError, AttributeError):
            yield {"msg_type": "kernel_dead", "content": {}, "resolved_cell_id": ""}
            return

        executor = _get_kernel_executor(project_id)

        def _get_msg():
            try:
                return client.get_iopub_msg(timeout=0.2)
            except Exception:
                return None

        try:
            msg = await asyncio.get_running_loop().run_in_executor(executor, _get_msg)
        except Exception as e:
            consecutive_errors += 1
            print(f"[kernel_manager] stream error for {project_id}: {e}")
            if consecutive_errors > 10:
                yield {"msg_type": "kernel_dead", "content": {}, "resolved_cell_id": ""}
                return
            await asyncio.sleep(0.5)
            continue

        if msg is None:
            await asyncio.sleep(0.05)
            continue

        consecutive_errors = 0
        msg_type: str = msg.get("msg_type", "")
        content: dict = msg.get("content", {})
        parent_header: dict = msg.get("parent_header", {})

        _kernels[project_id]["last_active"] = time.time()

        parent_msg_id = parent_header.get("msg_id", "")
        resolved_cell = ""
        if project_id in _parent_to_cell:
            resolved_cell = _parent_to_cell[project_id].get(parent_msg_id, "")

        # Fix binary plotly data so Plotly.js can render it
        if msg_type in ("display_data", "execute_result"):
            data = (content.get("data") or {})
            if "application/vnd.plotly.v1+json" in data:
                data["application/vnd.plotly.v1+json"] = _fix_plotly_spec(
                    data["application/vnd.plotly.v1+json"]
                )

        yield {
            "msg_type": msg_type,
            "content": _sanitize(content),
            "parent_msg_id": parent_msg_id,
            "resolved_cell_id": resolved_cell,
        }


def _sanitize(obj):
    """Ensure content is JSON-serializable (drop non-serializable values, fix NaN)."""
    def _fix(o):
        if isinstance(o, float) and (_math.isnan(o) or _math.isinf(o)):
            return None
        if isinstance(o, dict):
            return {k: _fix(v) for k, v in o.items()}
        if isinstance(o, list):
            return [_fix(v) for v in o]
        return o
    try:
        fixed = _fix(obj)
        json.dumps(fixed)
        return fixed
    except (TypeError, ValueError):
        return str(obj)


async def reap_idle_kernels():
    """Shut down kernels that have been idle longer than IDLE_TIMEOUT_SECONDS."""
    now = time.time()
    to_reap = [
        pid for pid, entry in _kernels.items()
        if now - entry["last_active"] > IDLE_TIMEOUT_SECONDS
    ]
    for pid in to_reap:
        await shutdown_kernel(pid)
