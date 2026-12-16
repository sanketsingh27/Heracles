import { z } from 'zod';

const errorBody = z.object({ error: z.string() });

export async function readJson<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = errorBody.safeParse(body);
    throw new Error(error.success ? error.data.error : `The request failed (${response.status}).`);
  }
  return schema.parse(body);
}

export function postJson<T>(path: string, schema: z.ZodType<T>, body: unknown) {
  return readJson(path, schema, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
