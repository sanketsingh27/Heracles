export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function requireSetting(value: string | undefined, name: string) {
  if (!value?.trim()) throw new ApiError(503, `Set ${name} on the Heracles server to use this integration.`);
  return value.trim();
}

export async function readBytes(request: Request, limit: number) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new ApiError(413, 'The upload is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'A request body is required.');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new ApiError(413, 'The upload is too large.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readBody(request: Request): Promise<unknown> {
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'Send an application/json body.');
  }
  const bytes = await readBytes(request, 256 * 1024);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new ApiError(400, 'The request body is not valid UTF-8 JSON.');
  }
}

export async function providerJson(provider: string, url: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal: init?.signal ?? AbortSignal.timeout(20_000) });
  } catch {
    throw new ApiError(502, `${provider} could not be reached. Try again.`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429) throw new ApiError(429, `${provider} rate or quota limit reached. Try again later.`);
    if (response.status === 401 || response.status === 403) throw new ApiError(502, `${provider} rejected the server credentials. Check the key or OAuth permissions.`);
    throw new ApiError(502, `${provider} returned HTTP ${response.status}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new ApiError(502, `${provider} returned invalid JSON.`);
  }
}
