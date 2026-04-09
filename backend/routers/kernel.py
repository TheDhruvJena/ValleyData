"""
WebSocket endpoint: ws://backend/api/kernel/{projectId}/ws

Protocol:
  Client → server:  { "type": "execute", "code": "...", "cell_id": "uuid" }
                    { "type": "restart" }
                    { "type": "ping" }

  Server → client:  All IOPub messages with added "cell_id" field
                    { "msg_type": "stream", "content": { "name": "stdout", "text": "..." }, "cell_id": "..." }
                    { "msg_type": "execute_result", "content": { "data": {...}, ... }, "cell_id": "..." }
                    { "msg_type": "display_data",   "content": { "data": {...}, ... }, "cell_id": "..." }
                    { "msg_type": "error",          "content": { "ename": "...", "traceback": [...] }, "cell_id": "..." }
                    { "msg_type": "status",         "content": { "execution_state": "idle|busy" }, "cell_id": "" }
                    { "msg_type": "pong" }
                    { "msg_type": "kernel_dead" }
"""
import asyncio
import json

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from services.kernel_manager import (
    execute_code,
    restart_kernel,
    stream_kernel_output,
    get_or_start_kernel,
)
from services.local_store import restore_csv_to_tmp

router = APIRouter()

# Maps project_id -> active cell_id (so we can annotate IOPub messages)
_active_cell: dict[str, str] = {}
# Set of project_ids currently restarting — forward_iopub should pause, not quit
_restarting: set[str] = set()


@router.websocket("/kernel/{project_id}/ws")
async def kernel_ws(
    websocket: WebSocket,
    project_id: str,
    uid: str = Query(""),
):
    await websocket.accept()

    # Restore CSV to /tmp if this is a returning session (?uid= from client)
    if uid:
        restore_csv_to_tmp(uid, project_id)

    # Ensure kernel is running — don't crash WS if kernel fails to start
    try:
        await get_or_start_kernel(project_id)
    except Exception as e:
        print(f"[kernel_ws] Failed to start kernel for {project_id}: {e}")
        await websocket.send_text(json.dumps({"msg_type": "kernel_dead", "cell_id": "", "content": {}}))
        await websocket.close()
        return

    # Task 1: forward kernel IOPub output to browser
    async def forward_iopub():
        while True:
            async for msg in stream_kernel_output(project_id):
                resolved = msg.pop("resolved_cell_id", "") or ""
                cell_id = resolved if resolved else _active_cell.get(project_id, "")
                msg["cell_id"] = cell_id

                # During restart, stream_kernel_output yields kernel_dead because
                # the old kernel entry was removed. Don't forward it — wait for
                # the restart to finish and reconnect the stream.
                if msg["msg_type"] == "kernel_dead" and project_id in _restarting:
                    break  # break inner loop, outer while will retry

                try:
                    await websocket.send_text(json.dumps(msg))
                except Exception:
                    return
                if msg["msg_type"] == "kernel_dead":
                    return

            # If we're here, the inner loop broke due to restart — wait and retry
            if project_id not in _restarting:
                return  # genuine kernel_dead, not a restart
            # Wait for restart to complete
            for _ in range(100):  # up to 50s
                await asyncio.sleep(0.5)
                if project_id not in _restarting:
                    break
            else:
                return  # restart took too long

    # Task 2: receive commands from browser
    async def receive_commands():
        try:
            while True:
                raw = await websocket.receive_text()
                try:
                    cmd = json.loads(raw)
                except json.JSONDecodeError:
                    continue

                cmd_type = cmd.get("type")

                if cmd_type == "execute":
                    cell_id = cmd.get("cell_id", "")
                    code = cmd.get("code", "")
                    _active_cell[project_id] = cell_id
                    try:
                        await execute_code(project_id, code, cell_id)
                    except Exception as e:
                        await websocket.send_text(json.dumps({
                            "msg_type": "error", "cell_id": cell_id,
                            "content": {"ename": "KernelError", "evalue": str(e), "traceback": []},
                        }))

                elif cmd_type == "restart":
                    _restarting.add(project_id)
                    try:
                        await restart_kernel(project_id)
                        await websocket.send_text(json.dumps({"msg_type": "kernel_restarted"}))
                    except Exception as e:
                        print(f"[kernel_ws] Restart failed for {project_id}: {e}")
                        await websocket.send_text(json.dumps({
                            "msg_type": "kernel_dead", "cell_id": "", "content": {},
                        }))
                    finally:
                        _restarting.discard(project_id)

                elif cmd_type == "ping":
                    await websocket.send_text(json.dumps({"msg_type": "pong"}))

        except WebSocketDisconnect:
            pass
        except Exception:
            pass

    try:
        await asyncio.gather(forward_iopub(), receive_commands())
    except Exception:
        pass
    finally:
        _active_cell.pop(project_id, None)
