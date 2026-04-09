"use client";
import { useEffect, useRef } from "react";
import { subscribeToProject } from "@/lib/firestore";
import { useProjectStore } from "@/store/projectStore";

export function useProjectSync(
  uid: string | null,
  projectId: string | null,
  onFirstLoad?: () => void,
) {
  const loadProject = useProjectStore((s) => s.loadProject);
  const firedRef = useRef(false);

  useEffect(() => {
    if (!uid || !projectId) return;
    firedRef.current = false;
    const unsub = subscribeToProject(uid, projectId, (project) => {
      loadProject({
        cells: project.cells ?? [],
        graphs: project.graphs ?? [],
        chatHistory: project.chatHistory ?? [],
        dataSummary: project.dataSummary as Record<string, unknown> | undefined,
        researchTopic: project.researchTopic,
      });
      if (!firedRef.current) {
        firedRef.current = true;
        onFirstLoad?.();
      }
    });
    return unsub;
  }, [uid, projectId, loadProject, onFirstLoad]);
}
