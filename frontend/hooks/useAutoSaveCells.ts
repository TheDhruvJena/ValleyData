"use client";
import { useEffect, useRef } from "react";
import { useProjectStore } from "@/store/projectStore";
import { useAuth } from "@/hooks/useAuth";
import { saveCells } from "@/lib/api";

/** Create a stable fingerprint of cells for change detection. */
function cellsFingerprint(cells: { id: string; cell_type: string; source: string }[]): string {
  return cells.map((c) => `${c.id}:${c.cell_type}:${c.source}`).join("\n");
}

/** Debounce-saves cells to the backend only when content actually changes. */
export function useAutoSaveCells(projectId: string | null) {
  const cells = useProjectStore((s) => s.cells);
  const { getIdToken } = useAuth();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedRef = useRef<string>("");

  useEffect(() => {
    if (!projectId || cells.length === 0) return;

    const fp = cellsFingerprint(cells);

    // Skip if nothing actually changed
    if (fp === lastSavedRef.current) return;

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      try {
        const token = await getIdToken();
        const cellsToSave = cells.map(({ id, cell_type, source }) => ({
          id,
          cell_type,
          source,
          outputs: [],
        }));
        await saveCells(projectId, cellsToSave, token);
        lastSavedRef.current = fp;
      } catch {
        // Silent — auto-save is best-effort
      }
    }, 2000);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [cells, projectId, getIdToken]);
}
