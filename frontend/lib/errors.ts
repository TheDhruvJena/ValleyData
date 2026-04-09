/** Structured API failure for UI messaging */

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly rawBody?: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function parseFailedResponse(res: Response): Promise<ApiError> {
  const raw = await res.text();
  let message = raw || res.statusText || "Request failed";
  try {
    const j = JSON.parse(raw) as unknown;
    if (typeof j === "object" && j !== null && "detail" in j) {
      const d = (j as { detail: unknown }).detail;
      message =
        typeof d === "string"
          ? d
          : Array.isArray(d)
            ? d
                .map((x) =>
                  typeof x === "object" && x && "msg" in x ? String((x as { msg: unknown }).msg) : String(x)
                )
                .join("; ")
            : String(d);
    }
  } catch {
    /* use raw */
  }
  return new ApiError(message, res.status, raw);
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}
