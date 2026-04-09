# ValleyData

AI-assisted research workspace: upload a dataset, pull related **arXiv** papers, extract figures, generate a **Jupyter** notebook with **Plotly** visualizations, and chat with **Gemini** while code runs in a live kernel.

**Repository:** [github.com/TheDhruvJena/ValleyData](https://github.com/TheDhruvJena/ValleyData)

![Architecture](architecture-diagram.svg)

## What you need

| Requirement | Notes |
|-------------|--------|
| **Python 3.11+** (3.12+ recommended) | Backend |
| **Node.js 18+** | Frontend |
| **Gemini API key** | [Google AI Studio](https://aistudio.google.com/apikey) — set as `GEMINI_API_KEY` |
| **Firebase project** (optional but recommended) | For Google Sign-In on the web app; same project as the service account if you verify tokens on the API |

## Quick start

### 1. Clone

```bash
git clone https://github.com/TheDhruvJena/ValleyData.git
cd ValleyData
```

### 2. Backend (FastAPI)

```bash
cd backend
python -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env — at minimum set GEMINI_API_KEY
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Leave this terminal running. Health check: [http://127.0.0.1:8000/health](http://127.0.0.1:8000/health) should return `{"status":"ok"}`.

### 3. Frontend (Next.js)

```bash
cd frontend
npm install
cp .env.local.example .env.local
# Edit .env.local — set NEXT_PUBLIC_FIREBASE_* and NEXT_PUBLIC_BACKEND_URL=http://localhost:8000
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### 4. Sign in and create a project

1. Use **Continue with Google** (requires Firebase web app config in `.env.local`).
2. On the **Projects** dashboard, click **New project**, upload a **CSV** or **JSON** file, enter a research topic, and wait for the pipeline (arXiv → figures → notebook cells → kernel run).
3. Open the project to use the **notebook**, **graphs**, and **AI chat** panels.

## Configuration

### Frontend (`.env.local`)

Copy from `frontend/.env.local.example`. You need:

- `NEXT_PUBLIC_BACKEND_URL` — API base URL (default `http://localhost:8000`).
- `NEXT_PUBLIC_FIREBASE_*` — from [Firebase Console](https://console.firebase.google.com/) → Project settings → Your apps → Web app config.

### Backend (`.env`)

Copy from `backend/.env.example`.

- **`GEMINI_API_KEY`** — required for chat, vision, and code generation.
- **`FIREBASE_SERVICE_ACCOUNT_PATH`** — optional; path to your Firebase **service account JSON**. If set, the API verifies Google ID tokens. If unset, use **`Authorization: Bearer local`** only (the default web client still sends a Firebase token when signed in with Google, so for Google Sign-In you normally set this path to match your Firebase project).
- **`ANTHROPIC_API_KEY`** — optional if you add Anthropic-backed features.

## Data storage

Projects are stored as JSON files under:

`data/valleydata/<user_uid>/<project_id>.json`

Override the root with the environment variable **`VALLEYDATA_DATA_DIR`** (absolute path). The `data/` directory is gitignored so your datasets and runs stay local.

## Scripts reference

| Command | Where | Purpose |
|---------|--------|---------|
| `uvicorn main:app --reload --host 127.0.0.1 --port 8000` | `backend/` | API dev server |
| `npm run dev` | `frontend/` | Next.js dev (port 3000) |
| `npm run build` | `frontend/` | Production build |
| `pytest` | `backend/` | Tests (`pytest.ini` sets `pythonpath`) |

## Troubleshooting

- **401 on API calls after Google Sign-In** — Set `FIREBASE_SERVICE_ACCOUNT_PATH` on the backend to a JSON key for the **same** Firebase project as the frontend, or use a flow that sends `Bearer local` if you add a local-only sign-in mode.
- **CORS** — Backend allows `http://localhost:3000` by default; change `main.py` if you use another origin.
- **Kernel / Jupyter issues** — Ensure `ipykernel` installed in the same venv as the backend; the server spawns kernels per project.

## License

Add a `LICENSE` file if you want to specify terms (e.g. MIT).
