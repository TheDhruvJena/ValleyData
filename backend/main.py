import asyncio
import traceback
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

load_dotenv()

from routers import upload, kernel, arxiv_search, chat, projects
from services.kernel_manager import reap_idle_kernels


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Start background kernel reaper
    reaper_task = asyncio.create_task(_kernel_reaper())
    yield
    reaper_task.cancel()
    try:
        await reaper_task
    except asyncio.CancelledError:
        pass


async def _kernel_reaper():
    while True:
        await asyncio.sleep(300)  # every 5 minutes
        await reap_idle_kernels()


app = FastAPI(title="ValleyData API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(upload.router, prefix="/api")
app.include_router(kernel.router, prefix="/api")
app.include_router(arxiv_search.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(projects.router, prefix="/api")


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Catch-all so unhandled errors return 500 instead of crashing uvicorn."""
    traceback.print_exc()
    return JSONResponse(
        status_code=500,
        content={"detail": f"Internal server error: {type(exc).__name__}: {str(exc)[:200]}"},
    )


@app.get("/health")
async def health():
    return {"status": "ok"}
