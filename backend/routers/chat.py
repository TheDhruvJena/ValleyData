"""
POST /api/chat/stream
Streams Gemini Pro responses via SSE.
When the response contains [NEW_CELL] blocks, executes them in the kernel.
"""
import json
import re
import uuid

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from utils.auth_middleware import get_current_user
from services.gemini_service import stream_chat
from services.kernel_manager import execute_code, get_or_start_kernel
from services.local_store import append_chat_message

router = APIRouter()

NEW_CELL_PATTERN = re.compile(r"\[NEW_CELL\](.*?)\[/NEW_CELL\]", re.DOTALL)


class ChatRequest(BaseModel):
    project_id: str
    message: str
    data_summary: dict = {}
    notebook_state: list[dict] = []
    graph_specs: list[dict] = []
    chat_history: list[dict] = []


@router.post("/chat/stream")
async def chat_stream(
    body: ChatRequest,
    user: dict = Depends(get_current_user),
):
    uid = user["uid"]

    async def event_stream():
        full_response = ""

        try:
            async for chunk in stream_chat(
                message=body.message,
                data_summary=body.data_summary,
                notebook_state=body.notebook_state,
                graph_specs=body.graph_specs,
                chat_history=body.chat_history,
            ):
                full_response += chunk
                yield f"data: {json.dumps({'type': 'text', 'chunk': chunk})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'type': 'error', 'message': str(e)})}\n\n"
            return

        # After full response, extract and execute [NEW_CELL] blocks
        new_cells = []
        for match in NEW_CELL_PATTERN.finditer(full_response):
            raw = match.group(1).strip()
            try:
                cell = json.loads(raw)
                cell["id"] = str(uuid.uuid4())
                cell["outputs"] = []
                new_cells.append(cell)
            except json.JSONDecodeError:
                # Fallback: treat raw content as code cell source
                new_cells.append({
                    "id": str(uuid.uuid4()),
                    "cell_type": "code",
                    "source": raw,
                    "outputs": [],
                })

        if new_cells:
            # Ensure kernel is running
            await get_or_start_kernel(body.project_id)

            for cell in new_cells:
                yield f"data: {json.dumps({'type': 'new_cell', 'cell': cell})}\n\n"
                if cell.get("cell_type") == "code":
                    await execute_code(
                        body.project_id,
                        cell["source"],
                        cell.get("id", ""),
                    )

        # Strip [NEW_CELL] blocks so the assistant bubble shows clean prose
        visible_text = NEW_CELL_PATTERN.sub("", full_response).strip()

        # Persist chat messages
        append_chat_message(uid, body.project_id, {
            "role": "user",
            "content": body.message,
        })
        append_chat_message(uid, body.project_id, {
            "role": "assistant",
            "content": visible_text,
        })

        yield f"data: {json.dumps({'type': 'finalize', 'content': visible_text, 'follow_up': None})}\n\n"
        yield f"data: {json.dumps({'type': 'done'})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
