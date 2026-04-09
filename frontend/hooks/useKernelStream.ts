"use client";
import { useEffect, useRef, useCallback } from "react";
import { useProjectStore } from "@/store/projectStore";
import { kernelWsUrl } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import type { CellOutput, PlotlyGraph } from "@/types";

const HEARTBEAT_INTERVAL = 25_000; // 25 seconds

/** Safely extract a string title from a Plotly spec — layout.title can be a
 *  string OR an object {text: "..."} in newer plotly-python versions. */
function _extractTitle(spec: Record<string, unknown>): string {
  const layout = spec.layout as Record<string, unknown> | undefined;
  const t = layout?.title;
  if (typeof t === "string") return t || "Graph";
  if (t && typeof t === "object") {
    const text = (t as Record<string, unknown>).text;
    if (typeof text === "string" && text) return text;
  }
  return "Graph";
}
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export function useKernelStream(projectId: string | null) {
  const { user } = useAuth();
  const ws = useRef<WebSocket | null>(null);
  const reconnectDelay = useRef(RECONNECT_BASE_MS);
  const heartbeatTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const shouldReconnect = useRef(true);

  const {
    appendCellOutput,
    clearCellOutputs,
    setKernelStatus,
    setExecutingCellId,
    upsertGraph,
    addCell,
  } = useProjectStore();

  const handleMessage = useCallback(
    (raw: string) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      const msgType = msg.msg_type as string;
      const content = (msg.content ?? {}) as Record<string, unknown>;
      const cellId = (msg.cell_id as string) ?? "";

      switch (msgType) {
        case "status": {
          const state = content.execution_state as string;
          if (state === "idle") setKernelStatus("idle");
          else if (state === "busy") setKernelStatus("busy");
          break;
        }

        case "execute_input":
          // Clear previous outputs when cell starts executing
          if (cellId) {
            clearCellOutputs(cellId);
            setExecutingCellId(cellId);
          }
          break;

        case "stream": {
          const output: CellOutput = {
            output_type: "stream",
            text: content.text as string,
          };
          appendCellOutput(cellId, output);
          break;
        }

        case "execute_result": {
          const data = content.data as Record<string, unknown>;
          const plotlySpec = data?.["application/vnd.plotly.v1+json"] as
            | Record<string, unknown>
            | undefined;
          if (plotlySpec) {
            upsertGraph({ id: cellId, title: _extractTitle(plotlySpec), spec: plotlySpec as PlotlyGraph["spec"] });
          }
          appendCellOutput(cellId, { output_type: "execute_result", data });
          break;
        }

        case "display_data": {
          const data = content.data as Record<string, unknown>;
          const plotlySpec = data?.["application/vnd.plotly.v1+json"] as
            | Record<string, unknown>
            | undefined;
          if (plotlySpec) {
            upsertGraph({ id: cellId, title: _extractTitle(plotlySpec), spec: plotlySpec as PlotlyGraph["spec"] });
          }
          appendCellOutput(cellId, { output_type: "display_data", data });
          break;
        }

        case "error": {
          appendCellOutput(cellId, {
            output_type: "error",
            ename: content.ename as string,
            evalue: content.evalue as string,
            traceback: content.traceback as string[],
          });
          break;
        }

        case "kernel_dead":
          setKernelStatus("dead");
          break;

        case "kernel_restarted":
          setKernelStatus("idle");
          break;
      }
    },
    [appendCellOutput, clearCellOutputs, setKernelStatus, setExecutingCellId, upsertGraph, addCell]
  );

  const connect = useCallback(() => {
    if (!projectId) return;
    if (ws.current?.readyState === WebSocket.OPEN) return;

    setKernelStatus("starting");
    const socket = new WebSocket(kernelWsUrl(projectId, user?.uid));
    ws.current = socket;

    socket.onopen = () => {
      reconnectDelay.current = RECONNECT_BASE_MS;
      setKernelStatus("idle");
      heartbeatTimer.current = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "ping" }));
        }
      }, HEARTBEAT_INTERVAL);
    };

    socket.onmessage = (e) => handleMessage(e.data);

    socket.onclose = () => {
      if (heartbeatTimer.current) clearInterval(heartbeatTimer.current);
      if (shouldReconnect.current) {
        setTimeout(() => {
          reconnectDelay.current = Math.min(
            reconnectDelay.current * 2,
            RECONNECT_MAX_MS
          );
          connect();
        }, reconnectDelay.current);
      }
    };

    socket.onerror = () => socket.close();
  }, [projectId, handleMessage, setKernelStatus, user?.uid]);

  useEffect(() => {
    shouldReconnect.current = true;
    connect();
    return () => {
      shouldReconnect.current = false;
      if (heartbeatTimer.current) clearInterval(heartbeatTimer.current);
      ws.current?.close();
    };
  }, [connect]);

  const executeCell = useCallback(
    (code: string, cellId: string) => {
      if (ws.current?.readyState === WebSocket.OPEN) {
        ws.current.send(JSON.stringify({ type: "execute", code, cell_id: cellId }));
      }
    },
    []
  );

  const restartKernel = useCallback(() => {
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: "restart" }));
      setKernelStatus("starting");
    }
  }, [setKernelStatus]);

  return { executeCell, restartKernel };
}
