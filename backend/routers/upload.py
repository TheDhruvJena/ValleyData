"""
POST /api/upload
- Accepts CSV, JSON, DAT, or WaveCatcher files
- Parses with pandas (or custom WaveCatcher parser), saves to /tmp for kernel access
- Stores data summary + CSV content (base64) in Firestore
"""
import base64
import io
import re
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from utils.auth_middleware import get_current_user
from services.local_store import save_project

router = APIRouter()

TMP_BASE = Path(tempfile.gettempdir()) / "valleydata"

# ── WaveCatcher parser ─────────────────────────────────────────────────────

_CH_RE = re.compile(
    r"=== CH: (\d+) EVENTID: (\d+) FCR: (\d+) "
    r"Baseline: ([\d.\-]+) V Amplitude: ([\d.\-]+) V "
    r"Charge:\s*([\d.\-]+) pC "
    r"LeadingEdgeTime:\s*([\d.\-]+) ns "
    r"TrailingEdgeTime:\s*([\d.\-]+) ns"
)
_TS_RE = re.compile(r"UnixTime = ([\d.]+)")
_WC_MAGIC = b"=== DATA FILE SAVED WITH SOFTWARE VERSION"


def _is_wavecatcher(raw: bytes) -> bool:
    return raw[:60].startswith(_WC_MAGIC)


def _parse_wavecatcher(raw: bytes, max_events: int = 500) -> pd.DataFrame:
    """Parse WaveCatcher ASCII DAT into a per-event-per-channel DataFrame."""
    lines = raw.split(b"\r\n")
    rows: list[dict] = []
    current_unix: float | None = None
    expect_data = False
    current_ch: dict | None = None
    events_seen = 0  # count events parsed (not the event number from file)

    for line in lines:
        s = line.decode("utf-8", errors="replace").strip()
        if not s:
            continue

        if s.startswith("=== EVENT "):
            events_seen += 1
            if events_seen > max_events:
                break

        elif "UnixTime" in s:
            m = _TS_RE.search(s)
            if m:
                current_unix = float(m.group(1))

        elif s.startswith("=== CH:"):
            m = _CH_RE.search(s)
            if m:
                current_ch = {
                    "event_id":        int(m.group(2)),
                    "channel":         int(m.group(1)),
                    "unix_time":       current_unix,
                    "baseline_V":      float(m.group(4)),
                    "amplitude_V":     float(m.group(5)),
                    "charge_pC":       float(m.group(6)),
                    "leading_edge_ns": float(m.group(7)),
                    "trailing_edge_ns":float(m.group(8)),
                }
                expect_data = True

        elif expect_data and current_ch is not None:
            vals = s.split()
            if len(vals) > 100:  # waveform data line
                arr = np.array([float(x) for x in vals])
                current_ch["waveform_mean_V"] = round(float(arr.mean()), 6)
                current_ch["waveform_std_V"]  = round(float(arr.std()),  6)
                current_ch["waveform_min_V"]  = round(float(arr.min()),  6)
                current_ch["waveform_max_V"]  = round(float(arr.max()),  6)
                current_ch["n_samples"]        = len(vals)
                rows.append(current_ch)
                current_ch = None
                expect_data = False

    return pd.DataFrame(rows)


def _is_dat_file(filename: str) -> bool:
    """Match .dat, .dat_0000, .DAT, etc."""
    name = filename.lower()
    return name.endswith(".dat") or bool(re.search(r"\.dat[_\-]\d+$", name)) or ".dat" in name


# ── Upload endpoint ────────────────────────────────────────────────────────

@router.post("/upload")
async def upload_data(
    file: UploadFile = File(...),
    topic: str = Form(...),
    project_id: str = Form(...),
    user: dict = Depends(get_current_user),
):
    uid = user["uid"]
    contents = await file.read()

    filename = file.filename or "data.csv"
    try:
        if filename.lower().endswith(".json"):
            df = pd.read_json(io.BytesIO(contents))

        elif _is_dat_file(filename) or _is_wavecatcher(contents):
            if _is_wavecatcher(contents):
                df = _parse_wavecatcher(contents)
                if df.empty:
                    raise ValueError("No events parsed from WaveCatcher file")
            else:
                # Generic DAT: try tab-sep then whitespace-sep
                try:
                    df = pd.read_csv(io.BytesIO(contents), sep="\t")
                    if df.shape[1] == 1:
                        raise ValueError("single column")
                except Exception:
                    df = pd.read_csv(io.BytesIO(contents), sep=r"\s+", engine="python")

        else:
            df = pd.read_csv(io.BytesIO(contents))

    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Could not parse file: {e}")

    data_summary = {
        "columns":  list(df.columns),
        "dtypes":   {col: str(dtype) for col, dtype in df.dtypes.items()},
        "row_count": len(df),
        "preview":  df.head(5).to_dict(orient="records"),
    }

    # Save CSV to /tmp for kernel access
    project_tmp = TMP_BASE / project_id
    project_tmp.mkdir(parents=True, exist_ok=True)
    local_path = project_tmp / "data.csv"
    df.to_csv(local_path, index=False)

    csv_b64 = base64.b64encode(df.to_csv(index=False).encode()).decode()

    save_project(uid, project_id, {
        "name":         filename,
        "researchTopic": topic,
        "dataSummary":  data_summary,
        "dataCsvB64":   csv_b64,
    })

    return {"project_id": project_id, "data_summary": data_summary}
