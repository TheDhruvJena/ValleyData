"use client";
import React, { useState, useEffect, useCallback } from "react";
import {
  Panel,
  Group as PanelGroup,
  Separator as PanelResizeHandle,
} from "react-resizable-panels";
import { NotebookPanel } from "./NotebookPanel";
import { GraphPanel } from "./GraphPanel";
import { ChatPanel } from "./ChatPanel";
import { useKernelStream } from "@/hooks/useKernelStream";
import { useProjectSync } from "@/hooks/useProjectSync";
import { useAutoSaveCells } from "@/hooks/useAutoSaveCells";
import { useProjectStore } from "@/store/projectStore";
import { useAuth } from "@/hooks/useAuth";
import { Loader2 } from "lucide-react";

interface Props {
  projectId: string;
}

class WorkspaceErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="flex flex-col items-center justify-center h-full text-gray-400 gap-4 bg-[#0f0f0f]">
          <p className="text-sm text-red-400">Workspace failed to load</p>
          <p className="text-xs text-gray-600 max-w-sm text-center">
            {this.state.error.message}
          </p>
          <button
            onClick={() => this.setState({ error: null })}
            className="text-xs px-3 py-1.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded hover:border-[#3a3a3a] text-gray-300 transition-colors"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function LoadingOverlay({ kernelStatus }: { kernelStatus: string }) {
  const steps = [
    { key: "kernel", label: "Starting kernel", done: kernelStatus !== "starting" },
    { key: "data", label: "Loading project data", done: false },
  ];

  const statusLabel =
    kernelStatus === "starting"
      ? "Connecting to Python kernel..."
      : "Loading project data...";

  return (
    <div className="absolute inset-0 z-10 bg-[#0f0f0f] flex flex-col items-center justify-center gap-6">
      <div className="flex flex-col items-center gap-3">
        <Loader2 className="animate-spin text-blue-500" size={28} />
        <p className="text-sm text-gray-300">{statusLabel}</p>
      </div>

      {/* Step list */}
      <div className="flex flex-col gap-2 w-56">
        {steps.map((step) => (
          <div key={step.key} className="flex items-center gap-2 text-xs">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                step.done ? "bg-green-500" : "bg-blue-500 animate-pulse"
              }`}
            />
            <span className={step.done ? "text-gray-500 line-through" : "text-gray-400"}>
              {step.label}
            </span>
          </div>
        ))}
      </div>

      {/* Progress bar */}
      <div className="w-48 h-0.5 bg-[#2a2a2a] rounded-full overflow-hidden">
        <div className="h-full w-1/2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-full animate-pulse" />
      </div>
    </div>
  );
}

export function WorkspaceLayout({ projectId }: Props) {
  const { user } = useAuth();
  const setProjectId = useProjectStore((s) => s.setProjectId);
  const kernelStatus = useProjectStore((s) => s.kernelStatus);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  React.useEffect(() => {
    setProjectId(projectId);
  }, [projectId, setProjectId]);

  const onFirstLoad = useCallback(() => setDataLoaded(true), []);
  useProjectSync(user?.uid ?? null, projectId, onFirstLoad);
  useAutoSaveCells(projectId);
  const { executeCell, restartKernel } = useKernelStream(projectId);

  // Fallback: hide loader after 4s regardless, don't block on kernel status
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 4000);
    return () => clearTimeout(t);
  }, []);

  // Only block on data loading, not kernel status (kernel shown in toolbar)
  const showLoader = !timedOut && !dataLoaded;

  return (
    <div className="h-[calc(100vh-48px)] bg-[#0f0f0f] relative">
      {showLoader && <LoadingOverlay kernelStatus={kernelStatus} />}

      <WorkspaceErrorBoundary>
        <PanelGroup orientation="horizontal" className="h-full">
          {/* Notebook */}
          <Panel defaultSize="25%" minSize="15%">
            <NotebookPanel executeCell={executeCell} restartKernel={restartKernel} />
          </Panel>

          <PanelResizeHandle className="w-1 bg-[#2a2a2a] hover:bg-blue-500/50 transition-colors cursor-col-resize" />

          {/* Graphs */}
          <Panel defaultSize="50%" minSize="25%">
            <GraphPanel />
          </Panel>

          <PanelResizeHandle className="w-1 bg-[#2a2a2a] hover:bg-blue-500/50 transition-colors cursor-col-resize" />

          {/* Chat */}
          <Panel defaultSize="25%" minSize="15%">
            <ChatPanel />
          </Panel>
        </PanelGroup>
      </WorkspaceErrorBoundary>
    </div>
  );
}
