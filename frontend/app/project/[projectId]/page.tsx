"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { getProject } from "@/lib/firestore";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";

// Disable SSR for the workspace — it uses DOM APIs (WebSocket, panel sizing,
// CodeMirror, Plotly) that fail during server-side rendering.
const WorkspaceLayout = dynamic(
  () => import("@/components/workspace/WorkspaceLayout").then((m) => m.WorkspaceLayout),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center bg-[#0f0f0f]">
        <Loader2 className="animate-spin text-blue-500" size={24} />
      </div>
    ),
  }
);

export default function ProjectPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const params = useParams();
  const projectId = params.projectId as string;
  const [projectTitle, setProjectTitle] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) router.push("/");
  }, [user, loading, router]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    getProject(user.uid, projectId)
      .then((p) => {
        if (!cancelled && p) setProjectTitle(p.name || null);
      })
      .catch(() => {
        if (!cancelled) setProjectTitle(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, projectId]);

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <Loader2 className="animate-spin text-outline" size={24} />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-surface overflow-hidden">
      {/* Top bar */}
      <header className="h-12 bg-surface-container-low border-b border-outline-variant/10 flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Back to projects"
            onClick={() => router.push("/dashboard")}
            className="text-on-surface-variant hover:text-on-surface transition-colors flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-sm">arrow_back</span>
          </button>
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded bg-gradient-to-br from-primary to-secondary flex items-center justify-center">
              <span className="material-symbols-outlined text-on-primary" style={{ fontSize: "12px" }}>hub</span>
            </div>
            <span className="font-headline font-bold text-primary text-sm">ValleyData</span>
          </div>
          <span className="text-outline-variant/40 text-xs">/</span>
          <span className="text-xs text-on-surface-variant font-body truncate max-w-[min(360px,50vw)]" title={projectTitle ?? projectId}>
            {projectTitle ?? projectId}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {user.photoURL && (
            <img
              src={user.photoURL}
              alt="avatar"
              className="w-6 h-6 rounded-full border border-outline-variant/30"
            />
          )}
        </div>
      </header>

      {/* 3-panel workspace */}
      <WorkspaceLayout projectId={projectId} />
    </div>
  );
}
