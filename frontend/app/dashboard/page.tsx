"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { listProjects, deleteProject } from "@/lib/firestore";
import { errorMessage } from "@/lib/errors";
import { DataUploader } from "@/components/upload/DataUploader";
import { Loader2, Trash2 } from "lucide-react";
import type { Project } from "@/types";

export default function DashboardPage() {
  const { user, loading, signOut } = useAuth();
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [showUploader, setShowUploader] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name?.toLowerCase().includes(q) ||
        p.researchTopic?.toLowerCase().includes(q) ||
        p.id?.toLowerCase().includes(q)
    );
  }, [projects, search]);

  const totalGraphs = useMemo(
    () => projects.reduce((sum, p) => sum + (p.graphs?.length ?? 0), 0),
    [projects]
  );

  const handleDelete = async (e: React.MouseEvent, projectId: string) => {
    e.stopPropagation();
    if (!user || !confirm("Delete this project? This cannot be undone.")) return;
    setDeletingId(projectId);
    try {
      await deleteProject(user.uid, projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
    } catch {
      alert("Failed to delete project");
    } finally {
      setDeletingId(null);
    }
  };

  useEffect(() => {
    if (!loading && !user) router.push("/");
  }, [user, loading, router]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setProjectsError(null);
    setLoadingProjects(true);
    listProjects(user.uid)
      .then((list) => {
        if (!cancelled) setProjects(list);
      })
      .catch((e) => {
        if (!cancelled) {
          setProjects([]);
          setProjectsError(errorMessage(e));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingProjects(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <Loader2 className="animate-spin text-outline" size={24} />
      </div>
    );
  }

  return (
    <div className="flex h-screen w-full bg-surface overflow-hidden">
      <aside className="bg-surface-container-low flex flex-col h-screen py-6 px-4 gap-8 w-56 shrink-0 border-r border-outline-variant/10">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-3 px-2 mb-4">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-secondary flex items-center justify-center">
              <span className="material-symbols-outlined text-on-primary text-xl">hub</span>
            </div>
            <div>
              <h1 className="font-headline font-bold text-lg text-primary">ValleyData</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowUploader(true)}
            className="bg-gradient-to-br from-primary to-secondary text-on-primary py-2.5 px-4 rounded-md font-semibold text-sm mb-4 flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
          >
            <span className="material-symbols-outlined text-sm">add</span>
            New project
          </button>

          <nav className="flex flex-col gap-1">
            <span className="flex items-center gap-3 text-primary font-semibold bg-surface-container-high rounded-md px-4 py-2">
              <span className="material-symbols-outlined">folder</span>
              <span className="font-body text-sm">Projects</span>
            </span>
          </nav>
        </div>

        <div className="mt-auto border-t border-outline-variant/10 pt-6">
          <button
            type="button"
            onClick={signOut}
            className="flex items-center gap-3 text-on-surface-variant px-4 py-2 hover:bg-surface-variant rounded-md transition-all w-full text-left"
          >
            <span className="material-symbols-outlined">logout</span>
            <span className="font-body text-sm">Sign out</span>
          </button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col overflow-hidden bg-surface min-w-0">
        <header className="bg-surface flex justify-between items-center w-full px-6 py-3 h-14 border-b border-outline-variant/10 shrink-0">
          <h2 className="font-headline text-lg font-semibold text-on-surface">Projects</h2>
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-xs text-on-surface-variant font-body truncate max-w-[180px]">
              {user.displayName ?? user.email ?? "Signed in"}
            </span>
            {user.photoURL && (
              <img
                src={user.photoURL}
                alt=""
                className="w-8 h-8 rounded-full border border-outline-variant/30 shrink-0"
              />
            )}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-6 md:p-8">
          <div className="max-w-7xl mx-auto">
            {projectsError && (
              <div
                role="alert"
                className="mb-6 rounded-lg border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-sm text-amber-100"
              >
                <p className="font-medium">Could not load projects</p>
                <p className="mt-1 text-amber-200/90">{projectsError}</p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8">
              <div>
                <p className="text-on-surface-variant text-sm font-label">
                  Open a project to work in the notebook, graphs, and AI chat.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex gap-6 text-sm">
                  <div>
                    <span className="text-on-surface-variant">Projects </span>
                    <span className="font-semibold text-on-surface">{projects.length}</span>
                  </div>
                  <div>
                    <span className="text-on-surface-variant">Graphs </span>
                    <span className="font-semibold text-on-surface">{totalGraphs}</span>
                  </div>
                </div>
                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-sm pointer-events-none">
                    search
                  </span>
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter by name or topic…"
                    className="bg-surface-container-high border border-outline-variant/20 rounded-lg pl-9 pr-3 py-2 text-xs w-56 max-w-full focus:outline-none focus:ring-1 focus:ring-primary/50 text-on-surface placeholder:text-on-surface-variant/50 font-body"
                  />
                </div>
              </div>
            </div>

            {loadingProjects ? (
              <div className="flex items-center justify-center h-40">
                <Loader2 className="animate-spin text-outline" size={20} />
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="border-2 border-dashed border-outline-variant/20 rounded-xl p-16 text-center">
                <span className="material-symbols-outlined text-4xl text-on-surface-variant/30 block mb-4">
                  science
                </span>
                <h3 className="font-headline text-lg text-on-surface mb-2">
                  {projects.length === 0 ? "No projects yet" : "No matches"}
                </h3>
                <p className="text-on-surface-variant text-sm mb-6">
                  {projects.length === 0
                    ? "Upload a dataset and describe your research topic to get started."
                    : "Try a different search term."}
                </p>
                {projects.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setShowUploader(true)}
                    className="inline-flex items-center gap-2 bg-gradient-to-br from-primary to-secondary text-on-primary py-2.5 px-6 rounded-md font-semibold text-sm hover:opacity-90 transition-opacity"
                  >
                    <span className="material-symbols-outlined text-sm">add</span>
                    New project
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {filteredProjects.map((p) => (
                  <div
                    key={p.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => router.push(`/project/${p.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        router.push(`/project/${p.id}`);
                      }
                    }}
                    className="relative bg-surface-container-high rounded-xl border border-outline-variant/10 hover:border-primary/25 transition-all p-5 flex flex-col group cursor-pointer text-left"
                  >
                    <div className="flex justify-between items-start mb-4">
                      <div className="w-10 h-10 rounded-lg bg-surface-container-highest flex items-center justify-center text-primary group-hover:scale-105 transition-transform">
                        <span className="material-symbols-outlined">insert_chart</span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => handleDelete(e, p.id)}
                        disabled={deletingId === p.id}
                        className="p-1.5 rounded-md text-on-surface-variant/40 hover:text-red-400 hover:bg-red-400/10 transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100"
                        title="Delete project"
                      >
                        {deletingId === p.id ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Trash2 size={14} />
                        )}
                      </button>
                    </div>
                    <h4 className="font-headline font-semibold text-sm mb-1 group-hover:text-primary transition-colors line-clamp-2">
                      {p.name || "Untitled"}
                    </h4>
                    <p className="text-xs text-on-surface-variant mb-4 line-clamp-3 leading-relaxed flex-1">
                      {p.researchTopic || "—"}
                    </p>
                    <div className="mt-auto flex items-center justify-between text-[10px] text-on-surface-variant">
                      <span>{p.graphs?.length ?? 0} graphs</span>
                      <span className="text-primary font-semibold">Open →</span>
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => setShowUploader(true)}
                  className="bg-surface-container-low rounded-xl border-2 border-dashed border-outline-variant/25 hover:border-primary/35 transition-all p-5 flex flex-col items-center justify-center gap-3 min-h-[200px] text-on-surface-variant hover:text-on-surface"
                >
                  <div className="w-10 h-10 rounded-lg bg-surface-container flex items-center justify-center text-on-surface-variant/50 group-hover:text-primary">
                    <span className="material-symbols-outlined">add</span>
                  </div>
                  <span className="text-xs font-medium">New project</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      {showUploader && <DataUploader onClose={() => setShowUploader(false)} />}
    </div>
  );
}
