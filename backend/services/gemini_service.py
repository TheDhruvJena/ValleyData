"""
Gemini API integration using the new google-genai SDK.
Falls back to Claude (Anthropic) on Gemini quota errors (429 / RESOURCE_EXHAUSTED).

- gemini-3-flash-preview: vision analysis + code gen + chat (primary)
- claude-sonnet-4-6:      fallback when Gemini quota is exhausted
"""
import asyncio
import json
import os
import re
import tempfile
from pathlib import Path
from typing import AsyncGenerator

from google import genai
from google.genai import types

_client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])

FLASH_MODEL = "gemini-3-flash-preview"   # vision / figure analysis
PRO_MODEL   = "gemini-3-flash-preview"   # code gen + chat

# ── Claude fallback ──────────────────────────────────────────
import anthropic as _anthropic

_ANTHROPIC_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
_claude = _anthropic.Anthropic(api_key=_ANTHROPIC_KEY) if _ANTHROPIC_KEY else None
CLAUDE_MODEL = "claude-sonnet-4-6"


def _is_quota_error(e: Exception) -> bool:
    msg = str(e).lower()
    return (
        "429" in msg or "503" in msg
        or "resource_exhausted" in msg
        or "quota" in msg
        or "rate" in msg
        or "unavailable" in msg
        or "overloaded" in msg
    )


def _claude_generate(prompt: str) -> str:
    """Synchronous Claude text generation (no streaming)."""
    if not _claude:
        raise RuntimeError("ANTHROPIC_API_KEY not set")
    msg = _claude.messages.create(
        model=CLAUDE_MODEL,
        max_tokens=8192,
        messages=[{"role": "user", "content": prompt}],
    )
    return msg.content[0].text


# ─────────────────────────────────────────────
# 1.  Figure analysis (Flash + vision)
# ─────────────────────────────────────────────

async def analyze_figures(figures: list[dict], topic: str) -> list[dict]:
    loop = asyncio.get_running_loop()
    results = []
    for fig in figures:
        analysis = await loop.run_in_executor(None, _analyze_one_figure, fig, topic)
        if analysis and analysis.get("is_chart"):
            results.append(analysis)
    return results


def _analyze_one_figure(fig: dict, topic: str) -> dict | None:
    prompt = (
        f"You are analyzing a figure from a scientific paper about: {topic}\n"
        f"Caption: {fig.get('caption', 'No caption')}\n\n"
        "1. Is this image a scientific chart or graph? Answer is_chart: true or false.\n"
        "2. If yes: chart type (scatter/line/bar/histogram/heatmap/box/violin)?\n"
        "3. What are the axes or what do they represent?\n"
        "4. What key insight or pattern is shown?\n\n"
        "Respond ONLY as valid JSON (no markdown):\n"
        '{"is_chart": bool, "chart_type": "...", "axes": "...", "insight": "..."}'
    )
    try:
        img_part = types.Part.from_bytes(
            data=__import__("base64").b64decode(fig["image_base64"]),
            mime_type="image/png",
        )
        response = _client.models.generate_content(
            model=FLASH_MODEL,
            contents=[prompt, img_part],
        )
        text = response.text.strip()
        json_match = re.search(r"\{.*\}", text, re.DOTALL)
        if json_match:
            result = json.loads(json_match.group())
            result["caption"] = fig.get("caption", "")
            return result
    except Exception:
        pass
    return None


# ─────────────────────────────────────────────
# 2.  Notebook code generation (Pro)
# ─────────────────────────────────────────────

CELL_SYSTEM_PROMPT = """You are an expert data scientist generating Jupyter notebook cells.

Given a research topic, paper figure descriptions, and a dataset schema, output a JSON array of cells.

Each cell: { "cell_type": "code"|"markdown", "source": "<content>" }

Rules:
- Use plotly.graph_objects (import as go) for ALL visualizations
- Every figure cell MUST end with exactly:
    import IPython.display, json as _json
    IPython.display.display({"application/vnd.plotly.v1+json": _json.loads(fig.to_json())}, raw=True)
- First code cell: imports (pandas, numpy, plotly.graph_objects as go, IPython.display)
- Second code cell: df = pd.read_csv('DATA_CSV_PATH') then df.head()  (DATA_CSV_PATH is replaced at generation time)
- Create 3-5 visualization cells inspired by the paper figures
- Add brief markdown cells between visualizations
- Output ONLY a JSON array, no surrounding text or markdown fences"""


async def generate_notebook_cells(
    topic: str,
    data_summary: dict,
    figure_analyses: list[dict],
    project_id: str,
) -> list[dict]:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        None, _generate_cells_sync, topic, data_summary, figure_analyses, project_id
    )


def _csv_path(project_id: str) -> str:
    return str(Path(tempfile.gettempdir()) / "valleydata" / project_id / "data.csv")


def _generate_cells_sync(topic, data_summary, figure_analyses, project_id):
    figures_desc = "\n".join([
        f"- {a['chart_type']} chart: {a['insight']} (axes: {a['axes']})"
        for a in figure_analyses[:8]
    ]) or "No specific figure types — use common visualizations for this domain."

    csv_path = _csv_path(project_id)
    prompt = (
        CELL_SYSTEM_PROMPT.replace("DATA_CSV_PATH", csv_path).replace("{project_id}", project_id)
        + f"\n\nResearch topic: {topic}\n"
        f"Dataset columns: {', '.join(data_summary.get('columns', []))}\n"
        f"Dtypes: {data_summary.get('dtypes', {})}\n"
        f"Rows: {data_summary.get('row_count', 'unknown')}\n\n"
        f"Figures from related papers:\n{figures_desc}\n\n"
        f"The CSV file path is: {csv_path}\n\n"
        "Generate the notebook cells JSON array now."
    )

    def _parse_cells(text: str):
        text = text.strip().replace("DATA_CSV_PATH", csv_path)
        json_match = re.search(r"\[.*\]", text, re.DOTALL)
        if not json_match:
            return None
        cells = json.loads(json_match.group())
        for cell in cells:
            if cell.get("source"):
                cell["source"] = cell["source"].replace(
                    "/tmp/valleydata/",
                    str(Path(tempfile.gettempdir()) / "valleydata") + "/"
                )
        return cells

    # Try Gemini first — fall back to Claude on ANY error
    try:
        response = _client.models.generate_content(model=PRO_MODEL, contents=prompt)
        cells = _parse_cells(response.text)
        if cells:
            return cells
    except Exception as e:
        print(f"Gemini code gen failed ({type(e).__name__}), trying Claude: {str(e)[:120]}")

    # Fall back to Claude (retry once on overload)
    for attempt in range(2):
        try:
            text = _claude_generate(prompt)
            cells = _parse_cells(text)
            if cells:
                return cells
        except Exception as e:
            if attempt == 0 and _is_quota_error(e):
                import time as _time
                print(f"Claude overloaded, retrying in 5s...")
                _time.sleep(5)
            else:
                print(f"Code gen (Claude) error: {e}")
                break

    return _fallback_cells(data_summary, project_id)


def _fallback_cells(data_summary, project_id):
    cols = data_summary.get("columns", ["x", "y"])
    csv_path = _csv_path(project_id)

    # Detect WaveCatcher columns for richer fallback
    is_wavecatcher = all(c in cols for c in ["waveform_max_V", "channel", "event_id"])
    col_a = cols[0] if cols else "x"
    col_b = cols[1] if len(cols) > 1 else col_a

    # Publication-quality plot theme (shared across all cells)
    PUB_THEME = (
        "# Publication-quality Plotly theme\n"
        "_pub_layout = dict(\n"
        "    template='plotly_white',\n"
        "    font=dict(family='serif', size=14, color='#222'),\n"
        "    title_font=dict(size=16, family='serif'),\n"
        "    xaxis=dict(showgrid=True, gridcolor='#ddd', gridwidth=1,\n"
        "              zeroline=False, linecolor='#222', linewidth=1.5,\n"
        "              mirror=True, ticks='outside', tickwidth=1.5, ticklen=5),\n"
        "    yaxis=dict(showgrid=True, gridcolor='#ddd', gridwidth=1,\n"
        "              zeroline=False, linecolor='#222', linewidth=1.5,\n"
        "              mirror=True, ticks='outside', tickwidth=1.5, ticklen=5),\n"
        "    plot_bgcolor='white', paper_bgcolor='white',\n"
        "    margin=dict(l=70, r=30, t=50, b=60),\n"
        ")"
    )

    base = [
        {"cell_type": "code", "source": (
            "import pandas as pd\nimport numpy as np\n"
            "import plotly.graph_objects as go\nfrom plotly.subplots import make_subplots\n"
            "import json as _json\nimport IPython.display\n\n"
            + PUB_THEME
        )},
        {"cell_type": "code", "source": (
            f"df = pd.read_csv(r'{csv_path}')\n"
            "print(f'Shape: {df.shape}')\n"
            "print(f'Channels: {sorted(df[\"channel\"].unique())}')\n"
            "df.head()"
        )},
    ]

    if is_wavecatcher:
        # Color palette for 8 channels (publication-quality, colorblind-friendly)
        base += [
            {"cell_type": "markdown", "source": (
                "## Event-by-Event Peak Voltage per Channel\n"
                "Scatter plot of the maximum waveform voltage for each event, "
                "separated by detector channel. High-amplitude outliers indicate "
                "signal events above the noise floor."
            )},
            {"cell_type": "code", "source": (
                "# Per-channel event-by-event peak voltage (research-style scatter)\n"
                "channels = sorted(df['channel'].unique())\n"
                "_ch_colors = ['#1f77b4','#ff7f0e','#2ca02c','#d62728',\n"
                "              '#9467bd','#8c564b','#e377c2','#555555']\n"
                "\n"
                "fig = make_subplots(rows=2, cols=4, shared_yaxes=True,\n"
                "    subplot_titles=[f'Channel {ch}' for ch in channels],\n"
                "    horizontal_spacing=0.03, vertical_spacing=0.12)\n"
                "\n"
                "for i, ch in enumerate(channels):\n"
                "    r, c = divmod(i, 4)\n"
                "    sub = df[df['channel'] == ch].sort_values('event_id')\n"
                "    fig.add_trace(go.Scatter(\n"
                "        x=sub['event_id'], y=sub['waveform_max_V'],\n"
                "        mode='markers',\n"
                "        marker=dict(size=3, color=_ch_colors[i % len(_ch_colors)], opacity=0.6),\n"
                "        name=f'Ch {ch}', showlegend=False,\n"
                "    ), row=r+1, col=c+1)\n"
                "\n"
                "fig.update_layout(**_pub_layout,\n"
                "    title='Event-by-Event Peak Voltage by Channel',\n"
                "    height=500, width=1000)\n"
                "fig.update_xaxes(title_text='Event Number', row=2)\n"
                "fig.update_yaxes(title_text='Peak Voltage (V)', col=1)\n"
                "IPython.display.display({'application/vnd.plotly.v1+json': _json.loads(fig.to_json())}, raw=True)"
            )},
            {"cell_type": "markdown", "source": (
                "## Single-Channel Peak Voltage Scatter\n"
                "Detailed view of the highest-gain channel showing event-by-event "
                "waveform peak, useful for identifying signal vs noise populations."
            )},
            {"cell_type": "code", "source": (
                "# Find channel with highest max voltage\n"
                "_ch_max = df.groupby('channel')['waveform_max_V'].max()\n"
                "_best_ch = int(_ch_max.idxmax())\n"
                "sub = df[df['channel'] == _best_ch].sort_values('event_id')\n"
                "\n"
                "fig = go.Figure()\n"
                "fig.add_trace(go.Scatter(\n"
                "    x=sub['event_id'], y=sub['waveform_max_V'],\n"
                "    mode='markers',\n"
                "    marker=dict(size=3.5, color='#1f77b4', opacity=0.7),\n"
                "    name=f'Channel {_best_ch}',\n"
                "))\n"
                "fig.update_layout(**_pub_layout,\n"
                "    title=f'Channel {_best_ch}: Event-by-Event Peak Voltage',\n"
                "    xaxis_title='Event Number',\n"
                "    yaxis_title=f'Maximum Voltage (Channel {_best_ch})',\n"
                "    showlegend=False, height=450, width=850)\n"
                "IPython.display.display({'application/vnd.plotly.v1+json': _json.loads(fig.to_json())}, raw=True)"
            )},
            {"cell_type": "markdown", "source": (
                "## Average Waveform Statistics Across Channels\n"
                "Mean waveform voltage averaged over all events per channel, with "
                "error bars showing the standard deviation. Reveals the relative "
                "gain and noise level of each channel."
            )},
            {"cell_type": "code", "source": (
                "# Mean waveform statistics per channel\n"
                "stats = df.groupby('channel').agg(\n"
                "    mean_V=('waveform_mean_V', 'mean'),\n"
                "    std_V=('waveform_mean_V', 'std'),\n"
                "    peak_mean=('waveform_max_V', 'mean'),\n"
                "    peak_std=('waveform_max_V', 'std'),\n"
                ").reset_index()\n"
                "\n"
                "fig = go.Figure()\n"
                "fig.add_trace(go.Bar(\n"
                "    x=[f'Ch {c}' for c in stats['channel']],\n"
                "    y=stats['peak_mean'],\n"
                "    error_y=dict(type='data', array=stats['peak_std'], visible=True,\n"
                "                thickness=1.5, width=4),\n"
                "    marker=dict(color=_ch_colors[:len(stats)], line=dict(width=1, color='#333')),\n"
                "    name='Peak V',\n"
                "))\n"
                "fig.update_layout(**_pub_layout,\n"
                "    title='Mean Peak Voltage per Channel',\n"
                "    xaxis_title='Channel',\n"
                "    yaxis_title='Mean Peak Voltage (V)',\n"
                "    showlegend=False, height=420, width=700)\n"
                "IPython.display.display({'application/vnd.plotly.v1+json': _json.loads(fig.to_json())}, raw=True)"
            )},
            {"cell_type": "markdown", "source": (
                "## Peak Voltage Distribution (All Channels Overlay)\n"
                "Histograms of the waveform peak voltage for all channels overlaid. "
                "The noise pedestal appears as a sharp peak at low voltages, while "
                "signal events create a broader tail."
            )},
            {"cell_type": "code", "source": (
                "fig = go.Figure()\n"
                "for i, ch in enumerate(channels):\n"
                "    sub = df[df['channel'] == ch]['waveform_max_V']\n"
                "    fig.add_trace(go.Histogram(\n"
                "        x=sub, name=f'Channel {ch}',\n"
                "        opacity=0.55, nbinsx=80,\n"
                "        marker_color=_ch_colors[i % len(_ch_colors)],\n"
                "        marker_line=dict(width=0.5, color='#333'),\n"
                "    ))\n"
                "fig.update_layout(**_pub_layout,\n"
                "    title='Peak Voltage Distribution by Channel',\n"
                "    xaxis_title='Peak Voltage (V)',\n"
                "    yaxis_title='Counts',\n"
                "    barmode='overlay',\n"
                "    legend=dict(x=0.72, y=0.95),\n"
                "    height=450, width=850)\n"
                "IPython.display.display({'application/vnd.plotly.v1+json': _json.loads(fig.to_json())}, raw=True)"
            )},
            {"cell_type": "markdown", "source": (
                "## Channel Comparison: Waveform RMS vs Peak\n"
                "Scatter of waveform standard deviation (proxy for RMS noise/signal) "
                "against peak voltage, colored by channel. Signal events cluster in "
                "the upper-right quadrant."
            )},
            {"cell_type": "code", "source": (
                "fig = go.Figure()\n"
                "for i, ch in enumerate(channels):\n"
                "    sub = df[df['channel'] == ch]\n"
                "    fig.add_trace(go.Scatter(\n"
                "        x=sub['waveform_max_V'], y=sub['waveform_std_V'],\n"
                "        mode='markers', name=f'Channel {ch}',\n"
                "        marker=dict(size=3.5, color=_ch_colors[i % len(_ch_colors)],\n"
                "                    opacity=0.5),\n"
                "    ))\n"
                "fig.update_layout(**_pub_layout,\n"
                "    title='Waveform RMS vs Peak Voltage',\n"
                "    xaxis_title='Peak Voltage (V)',\n"
                "    yaxis_title='Waveform Std Dev (V)',\n"
                "    legend=dict(x=0.01, y=0.99),\n"
                "    height=480, width=850)\n"
                "IPython.display.display({'application/vnd.plotly.v1+json': _json.loads(fig.to_json())}, raw=True)"
            )},
        ]
    else:
        base += [
            {"cell_type": "code", "source": (
                f"fig = go.Figure(go.Scatter(x=df['{col_a}'], y=df['{col_b}'], mode='markers',\n"
                f"    marker=dict(color='#1f77b4', size=5, opacity=0.6)))\n"
                f"fig.update_layout(**_pub_layout,\n"
                f"    title='{col_a} vs {col_b}',\n"
                f"    xaxis_title='{col_a}', yaxis_title='{col_b}')\n"
                "IPython.display.display({'application/vnd.plotly.v1+json': _json.loads(fig.to_json())}, raw=True)"
            )},
        ]

    return base


# ─────────────────────────────────────────────
# 3.  Chat streaming (Pro)
# ─────────────────────────────────────────────

CHAT_SYSTEM = """You are an expert ML/data science assistant embedded in ValleyData, a research visualization tool.
The user has a live Jupyter kernel with their dataset loaded as `df`.

Your capabilities:
- Suggest and explain visualizations
- Recommend ML models with specific hyperparameters and why
- Generate Python code using scikit-learn, XGBoost, or PyTorch
- Suggest preprocessing: one-hot encoding, normalization, feature engineering, PCA
- Explain model results and patterns in graphs

When you want to add new notebook code, wrap it in:
[NEW_CELL]
{"cell_type": "code", "source": "<python code with proper escaping>"}
[/NEW_CELL]

For visualization cells, always use plotly.graph_objects and end with:
    import IPython.display, json as _json
    IPython.display.display({"application/vnd.plotly.v1+json": _json.loads(fig.to_json())}, raw=True)

Be specific, practical, and concise. Always explain why you chose a particular model or approach."""


async def stream_chat(
    message: str,
    data_summary: dict,
    notebook_state: list[dict],
    graph_specs: list[dict],
    chat_history: list[dict],
) -> AsyncGenerator[str, None]:
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[str | None] = asyncio.Queue()

    cols = ", ".join(data_summary.get("columns", []))
    rows = data_summary.get("row_count", "?")
    recent_cells = "\n---\n".join([
        c.get("source", "")[:300] for c in notebook_state[-5:]
        if c.get("cell_type") == "code"
    ])
    graph_titles = ", ".join([g.get("title", "?") for g in graph_specs[:5]]) or "none"

    context = (
        f"Dataset: {rows} rows, columns: {cols}\n"
        f"Dtypes: {data_summary.get('dtypes', {})}\n\n"
        f"Recent cells:\n{recent_cells}\n\n"
        f"Current graphs: {graph_titles}"
    )
    system_with_context = CHAT_SYSTEM + "\n\n" + context

    # Build history for multi-turn
    contents = []
    for msg in chat_history[-10:]:
        role = "user" if msg["role"] == "user" else "model"
        contents.append(types.Content(role=role, parts=[types.Part.from_text(text=msg["content"])]))
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=message)]))

    config = types.GenerateContentConfig(
        system_instruction=system_with_context,
        temperature=0.7,
    )

    def _stream_sync():
        # Try Gemini streaming first
        gemini_failed = False
        try:
            stream = _client.models.generate_content_stream(
                model=PRO_MODEL,
                contents=contents,
                config=config,
            )
            for chunk in stream:
                if chunk.text:
                    loop.call_soon_threadsafe(queue.put_nowait, chunk.text)
            loop.call_soon_threadsafe(queue.put_nowait, None)
            return
        except Exception as e:
            if _is_quota_error(e):
                print("Gemini quota exceeded for chat — falling back to Claude")
                gemini_failed = True
            else:
                loop.call_soon_threadsafe(queue.put_nowait, f"\n[Error: {e}]")
                loop.call_soon_threadsafe(queue.put_nowait, None)
                return

        # Claude streaming fallback
        if gemini_failed and _claude:
            try:
                # Build Claude messages from history
                claude_msgs = []
                for msg in chat_history[-10:]:
                    role = "user" if msg["role"] == "user" else "assistant"
                    claude_msgs.append({"role": role, "content": msg["content"]})
                claude_msgs.append({"role": "user", "content": message})

                with _claude.messages.stream(
                    model=CLAUDE_MODEL,
                    max_tokens=4096,
                    system=system_with_context,
                    messages=claude_msgs,
                ) as stream:
                    for text in stream.text_stream:
                        loop.call_soon_threadsafe(queue.put_nowait, text)
            except Exception as e:
                loop.call_soon_threadsafe(queue.put_nowait, f"\n[Error: {e}]")
        elif gemini_failed:
            loop.call_soon_threadsafe(queue.put_nowait, "\n[Gemini quota exceeded. Set ANTHROPIC_API_KEY for Claude fallback.]")

        loop.call_soon_threadsafe(queue.put_nowait, None)

    loop.run_in_executor(None, _stream_sync)

    while True:
        chunk = await queue.get()
        if chunk is None:
            break
        yield chunk
