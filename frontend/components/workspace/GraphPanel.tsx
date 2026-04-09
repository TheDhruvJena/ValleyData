"use client";
import React, { useState, useEffect, useRef } from "react";
import { useProjectStore } from "@/store/projectStore";
import { BarChart2, Loader2 } from "lucide-react";
import type { PlotlyGraph } from "@/types";

/* ─── Plotly loader ──────────────────────────────────────────────────────────
 * Loads Plotly.js via CDN script tag (most reliable in Next.js).
 * Returns the global `window.Plotly` object once loaded.
 * ──────────────────────────────────────────────────────────────────────── */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PlotlyType = any;
const PLOTLY_CDN = "https://cdn.plot.ly/plotly-2.35.2.min.js";
let plotlyPromise: Promise<PlotlyType> | null = null;

function loadPlotly(): Promise<PlotlyType> {
  if (plotlyPromise) return plotlyPromise;
  plotlyPromise = new Promise((resolve, reject) => {
    // Already loaded?
    if ((window as unknown as Record<string, unknown>).Plotly) {
      resolve((window as unknown as Record<string, unknown>).Plotly);
      return;
    }
    const script = document.createElement("script");
    script.src = PLOTLY_CDN;
    script.async = true;
    script.onload = () => resolve((window as unknown as Record<string, unknown>).Plotly);
    script.onerror = () => reject(new Error("Failed to load Plotly.js from CDN"));
    document.head.appendChild(script);
  });
  return plotlyPromise;
}

function usePlotly() {
  const [plotly, setPlotly] = useState<PlotlyType>(null);
  useEffect(() => {
    loadPlotly()
      .then(setPlotly)
      .catch((err) => console.error("[GraphPanel]", err));
  }, []);
  return plotly;
}

/* ─── PlotlyChart ──────────────────────────────────────────────────────── */

function PlotlyChart({
  data,
  layout,
  graphId,
}: {
  data: unknown[];
  layout: Record<string, unknown>;
  graphId: string;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const Plotly = usePlotly();

  useEffect(() => {
    const el = divRef.current;
    if (!el || !Plotly) return;

    // Deep-clone: Plotly mutates data/layout in-place, but Zustand+Immer
    // freezes store objects.  structuredClone avoids the read-only error.
    const clonedData = structuredClone(data);
    const mergedLayout = structuredClone({
      ...layout,
      paper_bgcolor: "#1a1a1a",
      plot_bgcolor: "#1a1a1a",
      font: { color: "#e5e7eb", family: "Inter, sans-serif" },
      margin: { t: 40, r: 20, b: 50, l: 60 },
      autosize: true,
    });

    Plotly.react(el, clonedData, mergedLayout, {
      responsive: true,
      displayModeBar: true,
    });

    const ro = new ResizeObserver(() => {
      try { Plotly.Plots.resize(el); } catch {}
    });
    ro.observe(el);

    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Plotly, graphId, data, layout]);

  useEffect(() => {
    return () => {
      const el = divRef.current;
      if (el && Plotly?.purge) {
        try { Plotly.purge(el); } catch {}
      }
    };
  }, [Plotly]);

  if (!Plotly) {
    return (
      <div className="flex items-center justify-center h-full text-gray-500 gap-2">
        <Loader2 size={16} className="animate-spin" />
        <span className="text-xs">Loading Plotly...</span>
      </div>
    );
  }

  return <div ref={divRef} style={{ width: "100%", height: "100%" }} />;
}

/* ─── GraphPanel ───────────────────────────────────────────────────────── */

export function GraphPanel() {
  const graphs = useProjectStore((s) => s.graphs);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (activeIdx >= graphs.length && graphs.length > 0) {
      setActiveIdx(graphs.length - 1);
    }
  }, [graphs.length, activeIdx]);

  if (graphs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-gray-600 gap-3">
        <BarChart2 size={40} strokeWidth={1} />
        <p className="text-sm">Graphs will appear here</p>
        <p className="text-xs">Upload data and run the pipeline to generate visualizations</p>
      </div>
    );
  }

  const activeGraph = graphs[Math.min(activeIdx, graphs.length - 1)];

  return (
    <div className="flex flex-col h-full bg-[#0f0f0f]">
      {/* Tab bar */}
      {graphs.length > 1 && (
        <div className="flex gap-1 px-3 pt-2 pb-0 border-b border-[#2a2a2a] shrink-0 overflow-x-auto">
          {graphs.map((g, i) => (
            <button
              key={g.id}
              onClick={() => setActiveIdx(i)}
              className={`px-3 py-1.5 text-xs rounded-t whitespace-nowrap transition-colors ${
                i === activeIdx
                  ? "bg-[#1a1a1a] text-white border-t border-x border-[#2a2a2a]"
                  : "text-gray-500 hover:text-gray-300"
              }`}
            >
              {g.title || `Graph ${i + 1}`}
            </button>
          ))}
        </div>
      )}

      {/* Graph area */}
      <div className="flex-1 min-h-0 p-3">
        <div className="w-full h-full rounded-lg overflow-hidden border border-[#2a2a2a]">
          <PlotlyChart
            key={activeGraph.id}
            graphId={activeGraph.id}
            data={activeGraph.spec.data}
            layout={activeGraph.spec.layout}
          />
        </div>
      </div>

      {/* Parameters panel */}
      <GraphParameters graph={activeGraph} />
    </div>
  );
}

/* ─── Parameters ───────────────────────────────────────────────────────── */

function GraphParameters({ graph }: { graph: PlotlyGraph }) {
  const layout = graph.spec.layout as Record<string, unknown>;
  const data = graph.spec.data as Array<Record<string, unknown>>;
  const traces = data.filter((d) => d.name);
  if (!traces.length && !layout.xaxis && !layout.yaxis) return null;

  const axisTitle = (axis: unknown): string => {
    if (!axis || typeof axis !== "object") return "";
    const t = (axis as Record<string, unknown>).title;
    if (typeof t === "string") return t;
    if (t && typeof t === "object") return String((t as Record<string, unknown>).text ?? "");
    return "";
  };

  const titleText =
    typeof layout.title === "object"
      ? String((layout.title as Record<string, unknown>).text ?? "")
      : String(layout.title ?? "");

  return (
    <div className="shrink-0 border-t border-[#2a2a2a] px-3 py-2 bg-[#111]">
      <div className="text-xs text-gray-500 font-semibold mb-2 uppercase tracking-wide">
        Parameters
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-gray-400">
        {titleText && (
          <span>
            <span className="text-gray-600">Title: </span>{titleText}
          </span>
        )}
        {axisTitle(layout.xaxis) && (
          <span>
            <span className="text-gray-600">X: </span>{axisTitle(layout.xaxis)}
          </span>
        )}
        {axisTitle(layout.yaxis) && (
          <span>
            <span className="text-gray-600">Y: </span>{axisTitle(layout.yaxis)}
          </span>
        )}
        {traces.map((t, i) => (
          <span key={i} className="flex items-center gap-1">
            <span
              className="w-2 h-2 rounded-full inline-block"
              style={{
                backgroundColor: t.marker
                  ? String((t.marker as Record<string, unknown>).color ?? "#3b82f6")
                  : "#3b82f6",
              }}
            />
            {String(t.name)}
          </span>
        ))}
      </div>
    </div>
  );
}
