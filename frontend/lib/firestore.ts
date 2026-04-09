/**
 * Client-side API to the ValleyData backend.
 * Named "firestore" to match the import paths used throughout the app.
 * Internally calls the FastAPI backend (which uses local JSON storage).
 */
import type { Project } from "@/types";
import { parseFailedResponse } from "@/lib/errors";
import { auth } from "@/lib/firebase";

const BASE = process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:8000";

async function getToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) return "local";
  return user.getIdToken();
}

async function authHeaders(json = true): Promise<HeadersInit> {
  const token = await getToken();
  const h: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

export async function listProjects(_uid: string): Promise<Project[]> {
  const res = await fetch(`${BASE}/api/projects`, {
    headers: await authHeaders(false),
  });
  if (!res.ok) throw await parseFailedResponse(res);
  return res.json();
}

export async function getProject(
  _uid: string,
  projectId: string
): Promise<Project | null> {
  const res = await fetch(`${BASE}/api/projects/${projectId}`, {
    headers: await authHeaders(false),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw await parseFailedResponse(res);
  return res.json();
}

export async function createProject(
  _uid: string,
  projectId: string,
  data: Partial<Project>
): Promise<void> {
  const res = await fetch(`${BASE}/api/projects/${projectId}`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ ...data, createdAt: new Date().toISOString() }),
  });
  if (!res.ok) throw await parseFailedResponse(res);
}

export async function deleteProject(
  _uid: string,
  projectId: string
): Promise<void> {
  const res = await fetch(`${BASE}/api/projects/${projectId}`, {
    method: "DELETE",
    headers: await authHeaders(false),
  });
  if (!res.ok) throw await parseFailedResponse(res);
}

/**
 * Poll the backend every 3 seconds for project updates.
 * Returns an unsubscribe function.
 */
export function subscribeToProject(
  uid: string,
  projectId: string,
  callback: (project: Project) => void
): () => void {
  let cancelled = false;

  const tick = async () => {
    if (cancelled) return;
    try {
      const p = await getProject(uid, projectId);
      if (p && !cancelled) callback(p);
    } catch {
      /* ignore transient errors */
    }
  };

  tick();
  const id = setInterval(tick, 3000);

  return () => {
    cancelled = true;
    clearInterval(id);
  };
}
