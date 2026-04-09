"""Search arXiv and download PDFs."""
import asyncio
import os
import tempfile
from pathlib import Path
from typing import AsyncGenerator

import arxiv
import httpx

CACHE_DIR = Path(tempfile.gettempdir()) / "valleydata_arxiv_cache"
CACHE_DIR.mkdir(exist_ok=True)

MAX_PDF_BYTES = 15 * 1024 * 1024  # 15 MB
DOWNLOAD_DELAY = 3.0  # seconds between downloads (respect arXiv rate limit)


async def search_papers(topic: str, max_results: int = 5) -> list[dict]:
    """Return list of paper metadata dicts."""
    loop = asyncio.get_running_loop()

    def _search():
        search = arxiv.Search(
            query=topic,
            max_results=max_results,
            sort_by=arxiv.SortCriterion.Relevance,
        )
        results = []
        for paper in search.results():
            results.append({
                "arxiv_id": paper.entry_id.split("/")[-1],
                "title": paper.title,
                "abstract": paper.summary[:500],
                "pdf_url": paper.pdf_url,
                "authors": [a.name for a in paper.authors[:3]],
            })
        return results

    try:
        return await loop.run_in_executor(None, _search)
    except Exception:
        return []


async def download_pdfs(
    papers: list[dict],
    progress_callback=None,
) -> AsyncGenerator[tuple[dict, Path], None]:
    """
    Async generator that yields (paper_meta, local_pdf_path) for each paper.
    Downloads are sequential with DOWNLOAD_DELAY between them.
    """
    async with httpx.AsyncClient(follow_redirects=True, timeout=60) as client:
        for i, paper in enumerate(papers):
            arxiv_id = paper["arxiv_id"]
            cached_path = CACHE_DIR / f"{arxiv_id}.pdf"

            if cached_path.exists():
                if progress_callback:
                    await progress_callback(f"Using cached PDF for paper {i+1}/{len(papers)}: {paper['title'][:60]}")
                yield paper, cached_path
                continue

            if progress_callback:
                await progress_callback(f"Downloading paper {i+1}/{len(papers)}: {paper['title'][:60]}")

            try:
                # Stream download to check size
                pdf_bytes = b""
                async with client.stream("GET", paper["pdf_url"]) as response:
                    response.raise_for_status()
                    async for chunk in response.aiter_bytes(chunk_size=65536):
                        pdf_bytes += chunk
                        if len(pdf_bytes) > MAX_PDF_BYTES:
                            if progress_callback:
                                await progress_callback(f"Skipping paper {i+1}: PDF too large (>{MAX_PDF_BYTES // 1024 // 1024}MB)")
                            pdf_bytes = None
                            break

                if pdf_bytes is not None:
                    cached_path.write_bytes(pdf_bytes)
                    yield paper, cached_path

            except Exception as e:
                if progress_callback:
                    await progress_callback(f"Failed to download paper {i+1}: {e}")

            if i < len(papers) - 1:
                await asyncio.sleep(DOWNLOAD_DELAY)
