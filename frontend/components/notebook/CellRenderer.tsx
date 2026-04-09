"use client";
import React, { useMemo } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import { keymap } from "@codemirror/view";
import { Prec } from "@codemirror/state";
import { Play, Loader2, Trash2, ChevronUp, ChevronDown } from "lucide-react";
import { CellOutput } from "./CellOutput";
import type { Cell } from "@/types";

interface Props {
  cell: Cell;
  index: number;
  isExecuting: boolean;
  isFirst: boolean;
  isLast: boolean;
  onRun: (cellId: string, code: string) => void;
  onSourceChange: (cellId: string, source: string) => void;
  onDelete: (cellId: string) => void;
  onMove: (cellId: string, direction: "up" | "down") => void;
}

export function CellRenderer({
  cell,
  index,
  isExecuting,
  isFirst,
  isLast,
  onRun,
  onSourceChange,
  onDelete,
  onMove,
}: Props) {
  const runExtension = useMemo(
    () =>
      Prec.highest(
        keymap.of([
          {
            key: "Shift-Enter",
            run: () => {
              onRun(cell.id, cell.source);
              return true;
            },
          },
        ])
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cell.id, cell.source]
  );

  if (cell.cell_type === "markdown") {
    return (
      <div className="group relative px-4 py-2 text-sm text-gray-300 border-l-2 border-purple-500/30">
        <pre className="whitespace-pre-wrap font-sans">{cell.source}</pre>
        <button
          onClick={() => onDelete(cell.id)}
          className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 text-gray-600 hover:text-red-400 transition-all p-1 rounded"
          title="Delete cell"
        >
          <Trash2 size={11} />
        </button>
      </div>
    );
  }

  return (
    <div className="group relative border border-[#2a2a2a] rounded-lg overflow-hidden bg-[#1a1a1a] hover:border-[#3a3a3a] transition-colors">
      {/* Cell header */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#111] border-b border-[#2a2a2a]">
        <span className="text-xs text-gray-500 font-mono">In [{index + 1}]</span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => onMove(cell.id, "up")}
            disabled={isFirst}
            className="opacity-0 group-hover:opacity-100 text-gray-600 hover:text-gray-300 disabled:opacity-20 disabled:cursor-not-allowed transition-all p-0.5"
            title="Move up"
          >
            <ChevronUp size={12} />
          </button>
          <button
            onClick={() => onMove(cell.id, "down")}
            disabled={isLast}
            className="opacity-0 group-hover:opacity-100 text-gray-600 hover:text-gray-300 disabled:opacity-20 disabled:cursor-not-allowed transition-all p-0.5"
            title="Move down"
          >
            <ChevronDown size={12} />
          </button>
          <button
            onClick={() => onDelete(cell.id)}
            className="opacity-0 group-hover:opacity-100 text-gray-600 hover:text-red-400 transition-all p-0.5"
            title="Delete cell"
          >
            <Trash2 size={12} />
          </button>
          <button
            onClick={() => onRun(cell.id, cell.source)}
            disabled={isExecuting}
            title="Run cell (Shift+Enter)"
            className="flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 disabled:opacity-50 transition-colors ml-1"
          >
            {isExecuting ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Play size={12} />
            )}
            Run
          </button>
        </div>
      </div>

      {/* Code editor */}
      <CodeMirror
        value={cell.source}
        extensions={[python(), runExtension]}
        theme={oneDark}
        onChange={(val) => onSourceChange(cell.id, val)}
        basicSetup={{
          lineNumbers: true,
          highlightActiveLine: false,
          foldGutter: false,
        }}
        className="text-sm"
        style={{ fontSize: "12px" }}
      />

      {/* Outputs */}
      {cell.outputs.length > 0 && (
        <div className="border-t border-[#2a2a2a] bg-[#111] divide-y divide-[#1a1a1a]">
          {cell.outputs.map((output, i) => (
            <CellOutput key={i} output={output} />
          ))}
        </div>
      )}
    </div>
  );
}
