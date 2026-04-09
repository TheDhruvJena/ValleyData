"use client";
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import type { Cell, CellOutput, ChatMessage, PlotlyGraph } from "@/types";

interface ProjectState {
  projectId: string | null;
  cells: Cell[];
  graphs: PlotlyGraph[];
  chatHistory: ChatMessage[];
  kernelStatus: "idle" | "busy" | "dead" | "starting";
  executingCellId: string | null;
  dataSummary: Record<string, unknown>;
  researchTopic: string;
  pipelineProgress: string[];

  // Actions
  setProjectId: (id: string) => void;
  setCells: (cells: Cell[]) => void;
  addCell: (cell: Cell) => void;
  deleteCell: (cellId: string) => void;
  moveCell: (cellId: string, direction: "up" | "down") => void;
  updateCellSource: (cellId: string, source: string) => void;
  appendCellOutput: (cellId: string, output: CellOutput) => void;
  clearCellOutputs: (cellId: string) => void;
  upsertGraph: (graph: PlotlyGraph) => void;
  setKernelStatus: (status: ProjectState["kernelStatus"]) => void;
  setExecutingCellId: (id: string | null) => void;
  appendChatMessage: (msg: ChatMessage) => void;
  updateLastAssistantMessage: (content: string) => void;
  finalizeLastAssistantMessage: (content: string) => void;
  setDataSummary: (summary: Record<string, unknown>) => void;
  setResearchTopic: (topic: string) => void;
  addPipelineProgress: (msg: string) => void;
  clearPipelineProgress: () => void;
  loadProject: (project: {
    cells: Cell[];
    graphs: PlotlyGraph[];
    chatHistory: ChatMessage[];
    dataSummary?: Record<string, unknown>;
    researchTopic?: string;
  }) => void;
}

export const useProjectStore = create<ProjectState>()(
  immer((set) => ({
    projectId: null,
    cells: [],
    graphs: [],
    chatHistory: [],
    kernelStatus: "starting",
    executingCellId: null,
    dataSummary: {},
    researchTopic: "",
    pipelineProgress: [],

    setProjectId: (id) =>
      set((s) => {
        s.projectId = id;
      }),

    setCells: (cells) =>
      set((s) => {
        s.cells = cells;
      }),

    addCell: (cell) =>
      set((s) => {
        s.cells.push(cell);
      }),

    deleteCell: (cellId) =>
      set((s) => {
        s.cells = s.cells.filter((c) => c.id !== cellId);
      }),

    moveCell: (cellId, direction) =>
      set((s) => {
        const idx = s.cells.findIndex((c) => c.id === cellId);
        if (idx < 0) return;
        const target = direction === "up" ? idx - 1 : idx + 1;
        if (target < 0 || target >= s.cells.length) return;
        const tmp = s.cells[idx];
        s.cells[idx] = s.cells[target];
        s.cells[target] = tmp;
      }),

    updateCellSource: (cellId, source) =>
      set((s) => {
        const cell = s.cells.find((c) => c.id === cellId);
        if (cell) cell.source = source;
      }),

    appendCellOutput: (cellId, output) =>
      set((s) => {
        const cell = s.cells.find((c) => c.id === cellId);
        if (cell) {
          // Merge consecutive stream outputs for the same stream name
          if (
            output.output_type === "stream" &&
            cell.outputs.length > 0
          ) {
            const last = cell.outputs[cell.outputs.length - 1];
            if (last.output_type === "stream" && last.text !== undefined) {
              last.text += output.text ?? "";
              return;
            }
          }
          cell.outputs.push(output);
        }
      }),

    clearCellOutputs: (cellId) =>
      set((s) => {
        const cell = s.cells.find((c) => c.id === cellId);
        if (cell) cell.outputs = [];
      }),

    upsertGraph: (graph) =>
      set((s) => {
        const idx = s.graphs.findIndex((g) => g.id === graph.id);
        if (idx >= 0) {
          s.graphs[idx] = graph;
        } else {
          s.graphs.push(graph);
        }
      }),

    setKernelStatus: (status) =>
      set((s) => {
        s.kernelStatus = status;
        if (status === "idle") s.executingCellId = null;
      }),

    setExecutingCellId: (id) =>
      set((s) => {
        s.executingCellId = id;
      }),

    appendChatMessage: (msg) =>
      set((s) => {
        s.chatHistory.push(msg);
      }),

    updateLastAssistantMessage: (content) =>
      set((s) => {
        const last = s.chatHistory[s.chatHistory.length - 1];
        if (last && last.role === "assistant") {
          last.content += content;
        }
      }),

    finalizeLastAssistantMessage: (content) =>
      set((s) => {
        const last = s.chatHistory[s.chatHistory.length - 1];
        if (last && last.role === "assistant") {
          last.content = content;
        }
      }),

    setDataSummary: (summary) =>
      set((s) => {
        s.dataSummary = summary;
      }),

    setResearchTopic: (topic) =>
      set((s) => {
        s.researchTopic = topic;
      }),

    addPipelineProgress: (msg) =>
      set((s) => {
        s.pipelineProgress.push(msg);
      }),

    clearPipelineProgress: () =>
      set((s) => {
        s.pipelineProgress = [];
      }),

    loadProject: (project) =>
      set((s) => {
        // Merge cells: preserve in-memory outputs AND source edits so they
        // don't vanish on the next poll cycle while the user is editing or
        // the kernel is still running.
        const byId = new Map(s.cells.map((c) => [c.id, c]));
        s.cells = (project.cells ?? []).map((incoming) => {
          const existing = byId.get(incoming.id);
          if (existing) {
            return {
              ...incoming,
              // Always prefer in-memory source (user may be editing it)
              source: existing.source,
              // Always preserve live outputs
              outputs: existing.outputs,
            };
          }
          return incoming;
        });
        s.graphs = project.graphs ?? [];
        s.chatHistory = project.chatHistory ?? [];
        s.dataSummary = project.dataSummary ?? {};
        s.researchTopic = project.researchTopic ?? "";
      }),
  }))
);
