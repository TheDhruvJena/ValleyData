const BASE = process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:8000";

async function headers(idToken: string): Promise<HeadersInit> {
  return { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
}

export async function uploadData(
  file: File,
  topic: string,
  projectId: string,
  idToken: string
): Promise<{ data_summary: Record<string, unknown> }> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("topic", topic);
  fd.append("project_id", projectId);
  const res = await fetch(`${BASE}/api/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}` },
    body: fd,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function startArxivPipeline(
  topic: string,
  projectId: string,
  dataSummary: Record<string, unknown>,
  idToken: string
): Promise<Response> {
  const res = await fetch(`${BASE}/api/arxiv/search`, {
    method: "POST",
    headers: await headers(idToken),
    body: JSON.stringify({ topic, project_id: projectId, data_summary: dataSummary }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res; // caller reads as SSE stream
}

export async function* streamChat(
  message: string,
  projectId: string,
  dataSummary: Record<string, unknown>,
  notebookState: unknown[],
  graphSpecs: unknown[],
  chatHistory: unknown[],
  idToken: string
): AsyncGenerator<{ type: string; [key: string]: unknown }> {
  const res = await fetch(`${BASE}/api/chat/stream`, {
    method: "POST",
    headers: await headers(idToken),
    body: JSON.stringify({
      message,
      project_id: projectId,
      data_summary: dataSummary,
      notebook_state: notebookState,
      graph_specs: graphSpecs,
      chat_history: chatHistory,
    }),
  });
  if (!res.ok) throw new Error(await res.text());
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          yield JSON.parse(line.slice(6));
        } catch {}
      }
    }
  }
}

export async function* streamArxivPipeline(
  response: Response
): AsyncGenerator<{ type: string; [key: string]: unknown }> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          yield JSON.parse(line.slice(6));
        } catch {}
      }
    }
  }
}

export async function saveCells(
  projectId: string,
  cells: unknown[],
  idToken: string
): Promise<void> {
  const res = await fetch(`${BASE}/api/projects/${projectId}`, {
    method: "POST",
    headers: await headers(idToken),
    body: JSON.stringify({ cells }),
  });
  if (!res.ok) throw new Error(await res.text());
}

export function kernelWsUrl(projectId: string, uid?: string): string {
  const base = BASE.replace(/^http/, "ws");
  const url = `${base}/api/kernel/${projectId}/ws`;
  return uid ? `${url}?uid=${uid}` : url;
}
