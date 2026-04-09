"use client";
import React from "react";
import { Plus, RotateCcw, PlaySquare } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { CellRenderer } from "@/components/notebook/CellRenderer";
import { useProjectStore } from "@/store/projectStore";

interface Props {
  executeCell: (code: string, cellId: string) => void;
  restartKernel: () => void;
}

export function NotebookPanel({ executeCell, restartKernel }: Props) {
  const { cells, kernelStatus, executingCellId, addCell, updateCellSource, deleteCell, moveCell } =
    useProjectStore();

  const handleRun = (cellId: string, code: string) => {
    executeCell(code, cellId);
  };

  const handleRunAll = async () => {
    const codeCells = cells.filter((c) => c.cell_type === "code" && c.source.trim());
    for (const cell of codeCells) {
      executeCell(cell.source, cell.id);
      // Small delay between cells so kernel processes them in order
      await new Promise((r) => setTimeout(r, 150));
    }
  };

  const handleAddCell = () => {
    addCell({
      id: uuidv4(),
      cell_type: "code",
      source: "",
      outputs: [],
    });
  };

  const statusColor = {
    idle: "bg-green-500",
    busy: "bg-yellow-500 animate-pulse",
    dead: "bg-red-500",
    starting: "bg-blue-500 animate-pulse",
  }[kernelStatus];

  return (
    <div className="flex flex-col h-full bg-[#0f0f0f]">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#2a2a2a] bg-[#111] shrink-0">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${statusColor}`} />
          <span className="text-xs text-gray-400 capitalize">Kernel: {kernelStatus}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={handleRunAll}
            disabled={kernelStatus === "dead" || kernelStatus === "starting" || cells.length === 0}
            className="flex items-center gap-1 text-xs px-2 py-0.5 rounded text-gray-400 hover:text-white hover:bg-[#2a2a2a] disabled:opacity-40 transition-colors"
            title="Run all cells"
          >
            <PlaySquare size={13} />
            Run All
          </button>
          <button
            onClick={restartKernel}
            className="text-gray-500 hover:text-gray-300 transition-colors p-1 rounded hover:bg-[#2a2a2a]"
            title="Restart kernel"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      {/* Cells */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {cells.length === 0 && (
          <div className="flex flex-col items-center justify-center h-32 text-gray-600 text-sm">
            <p>No cells yet.</p>
            <p className="text-xs mt-1">Upload data to generate visualizations.</p>
          </div>
        )}
        {cells.map((cell, i) => (
          <CellRenderer
            key={cell.id}
            cell={cell}
            index={i}
            isExecuting={executingCellId === cell.id}
            isFirst={i === 0}
            isLast={i === cells.length - 1}
            onRun={handleRun}
            onSourceChange={updateCellSource}
            onDelete={deleteCell}
            onMove={moveCell}
          />
        ))}

        <button
          onClick={handleAddCell}
          className="w-full flex items-center justify-center gap-2 py-2 text-xs text-gray-600 hover:text-gray-400 border border-dashed border-[#2a2a2a] hover:border-[#3a3a3a] rounded-lg transition-colors"
        >
          <Plus size={12} />
          Add cell
        </button>
      </div>
    </div>
  );
}
