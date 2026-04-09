"""
POST /api/arxiv/search
Streams progress via SSE, runs full pipeline:
  arXiv search → PDF download → figure extraction → Gemini analysis → code generation → kernel execution
"""
import asyncio
import json
import uuid

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from utils.auth_middleware import get_current_user
from services.arxiv_service import search_papers, download_pdfs
from services.pdf_extractor import extract_figures
from services.gemini_service import analyze_figures, generate_notebook_cells
from services.kernel_manager import execute_code_blocking_collect_graphs, get_or_start_kernel
from services.local_store import save_project, save_cells, save_graphs

router = APIRouter()


class ArxivSearchRequest(BaseModel):
    topic: str
    project_id: str
    data_summary: dict


@router.post("/arxiv/search")
async def arxiv_search(
    body: ArxivSearchRequest,
    user: dict = Depends(get_current_user),
):
    uid = user["uid"]

    async def event_stream():
        try:
            async for chunk in _pipeline_gen(body, uid):
                yield chunk
        except Exception as e:
            yield f"data: {json.dumps({'type': 'error', 'message': str(e)})}\n\n"

    async def _pipeline_gen(body: ArxivSearchRequest, uid: str):
        all_figures = []
        papers_meta = []

        # ── Step 1: Search arXiv ──────────────────────────────────────
        yield f"data: {json.dumps({'type': 'progress', 'message': f'Searching arXiv for {body.topic!r}...'})}\n\n"

        papers = await search_papers(body.topic, max_results=5)
        if not papers:
            yield f"data: {json.dumps({'type': 'progress', 'message': 'arXiv unavailable or no papers found — skipping to code generation'})}\n\n"
        else:
            yield f"data: {json.dumps({'type': 'papers', 'papers': papers})}\n\n"

        # ── Step 2: Download PDFs + extract figures ───────────────────
        async def dl_progress(msg: str):
            return  # We'll yield inline

        paper_idx = 0
        async for paper, pdf_path in download_pdfs(papers):
            paper_idx += 1
            msg = f"Extracting figures from paper {paper_idx}: {paper['title'][:50]}..."
            yield f"data: {json.dumps({'type': 'progress', 'message': msg})}\n\n"

            loop = asyncio.get_running_loop()
            figures = await loop.run_in_executor(None, extract_figures, pdf_path)

            yield f"data: {json.dumps({'type': 'progress', 'message': f'Found {len(figures)} figures in paper {paper_idx}'})}\n\n"

            papers_meta.append({**paper, "figures_extracted": len(figures)})
            all_figures.extend(figures)

        if not all_figures:
            yield f"data: {json.dumps({'type': 'progress', 'message': 'No figures extracted — generating default visualizations'})}\n\n"

        # ── Step 3: Gemini vision analysis ────────────────────────────
        yield f"data: {json.dumps({'type': 'progress', 'message': f'Analyzing {len(all_figures)} figures with Gemini Vision...'})}\n\n"
        figure_analyses = await analyze_figures(all_figures, body.topic)
        yield f"data: {json.dumps({'type': 'progress', 'message': f'Identified {len(figure_analyses)} relevant charts'})}\n\n"

        # ── Step 4: Generate notebook cells ───────────────────────────
        yield f"data: {json.dumps({'type': 'progress', 'message': 'Generating visualization code...'})}\n\n"
        cells = await generate_notebook_cells(
            topic=body.topic,
            data_summary=body.data_summary,
            figure_analyses=figure_analyses,
            project_id=body.project_id,
        )

        # Assign UUIDs to cells
        for cell in cells:
            cell["id"] = str(uuid.uuid4())
            cell["outputs"] = []

        yield f"data: {json.dumps({'type': 'cells', 'cells': cells})}\n\n"

        # ── Step 5: Execute cells in kernel (server-side; browser WS not connected yet) ──
        yield f"data: {json.dumps({'type': 'progress', 'message': 'Starting Jupyter kernel and executing cells...'})}\n\n"
        await get_or_start_kernel(body.project_id)

        collected_graphs: list[dict] = []
        code_cells = [c for c in cells if c.get("cell_type") == "code"]
        for j, cell in enumerate(code_cells):
            yield f"data: {json.dumps({'type': 'progress', 'message': f'Executing cell {j+1}/{len(code_cells)}...'})}\n\n"
            graphs = await execute_code_blocking_collect_graphs(
                body.project_id, cell["source"], cell["id"]
            )
            collected_graphs.extend(graphs)

        # ── Save to Firestore ─────────────────────────────────────────
        save_project(uid, body.project_id, {"arxivPapers": papers_meta})
        save_cells(uid, body.project_id, cells)
        if collected_graphs:
            save_graphs(uid, body.project_id, collected_graphs)

        yield f"data: {json.dumps({'type': 'done', 'message': 'Pipeline complete!'})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
