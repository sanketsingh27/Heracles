import { z } from 'zod';
import { artifactRevision } from '../shared/workspace';
import { localWorkspace } from './access';
import type { IntegrationEnv } from './env';
import { ApiError, json, readBytes } from './http';

const row = artifactRevision.omit({ approved: true, shared: true }).extend({ approved: z.number(), shared: z.number() })
  .transform(({ approved, shared, ...data }) => ({ ...data, approved: Boolean(approved), shared: Boolean(shared) }));
const columns = 'id, filename, approved_at IS NOT NULL AS approved, share_hash IS NOT NULL AS shared';
const maxPdfBytes = 2 * 1024 * 1024;
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async (bytes: Uint8Array<ArrayBuffer>) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
const digestText = (text: string) => digest(new TextEncoder().encode(text));

async function download(bucket: R2Bucket, artifact: { id: string; filename: string }) {
  const object = await bucket.get(artifact.id);
  if (!object) throw new ApiError(404, 'PDF not found.');
  return new Response(object.body, { headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="artifact.pdf"; filename*=UTF-8''${encodeURIComponent(artifact.filename).replaceAll("'", '%27').replaceAll('(', '%28').replaceAll(')', '%29').replaceAll('*', '%2A')}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
  } });
}

export async function downloadShare(env: IntegrationEnv, token: string) {
  const artifact = await env.DB.prepare(`
    SELECT id, filename FROM artifact_revisions WHERE share_hash = ? AND approved_at IS NOT NULL
  `).bind(await digestText(token)).first<{ id: string; filename: string }>();
  if (!artifact) throw new ApiError(404, 'This link is invalid or has been revoked.');
  return download(env.ARTIFACTS, artifact);
}

export async function artifactRoute(request: Request, url: URL, env: IntegrationEnv, companyId: string, id?: string, action?: string) {
  const { method } = request;
  const db = env.DB;
  if (!id && method === 'GET') {
    const { results } = await db.prepare(`SELECT ${columns} FROM artifact_revisions WHERE company_id = ? ORDER BY created_at DESC, id`).bind(companyId).all();
    return json(z.array(row).parse(results));
  }
  if (!id && method === 'POST') {
    if (!await db.prepare(`SELECT 1 FROM outreach_cases WHERE company_id = ? AND qualified_at IS NOT NULL AND status != 'skipped'`).bind(companyId).first()) {
      throw new ApiError(409, 'Qualify this case before adding a PDF.');
    }
    const filename = url.searchParams.get('filename')?.trim();
    if (!filename || filename.length > 160 || /[\x00-\x1f/\\]/.test(filename) || !/\.pdf$/i.test(filename) || request.headers.get('Content-Type') !== 'application/pdf') {
      throw new ApiError(415, 'Choose a PDF file.');
    }
    const bytes = await readBytes(request, maxPdfBytes);
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new ApiError(415, 'The upload does not have a PDF header.');
    const id = await digestText(JSON.stringify([companyId, filename, await digest(bytes)]));
    await env.ARTIFACTS.put(id, bytes, { httpMetadata: { contentType: 'application/pdf' } });
    const revision = await db.prepare(`
      INSERT INTO artifact_revisions (id, filename, company_id) VALUES (?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET filename = excluded.filename RETURNING ${columns}
    `).bind(id, filename, companyId).first();
    return json(row.parse(revision));
  }
  if (id && !action && method === 'GET') {
    const artifact = await db.prepare(`SELECT id, filename FROM artifact_revisions WHERE company_id = ? AND id = ?`)
      .bind(companyId, id).first<{ id: string; filename: string }>();
    if (!artifact) throw new ApiError(404, 'PDF not found.');
    return download(env.ARTIFACTS, artifact);
  }
  if (id && action === 'approve' && method === 'POST') {
    const approved = await db.prepare(`
      UPDATE artifact_revisions SET approved_at = COALESCE(approved_at, CURRENT_TIMESTAMP)
      WHERE company_id = ? AND id = ? AND EXISTS (
        SELECT 1 FROM outreach_cases WHERE company_id = ? AND qualified_at IS NOT NULL AND status != 'skipped'
      ) RETURNING ${columns}
    `).bind(companyId, id, companyId).first();
    if (!approved) throw new ApiError(409, 'Qualify this case and select a valid PDF before approval.');
    return json(row.parse(approved));
  }
  if (id && action === 'share' && method === 'POST') {
    const publicOrigin = URL.parse(localWorkspace(url, env) ? url.origin : (env.SHARE_ORIGIN ?? ''));
    if (!publicOrigin || (!localWorkspace(url, env) && (publicOrigin.protocol !== 'https:' || publicOrigin.origin !== env.SHARE_ORIGIN || publicOrigin.origin === env.OPERATOR_ORIGIN))) {
      throw new ApiError(503, 'Set SHARE_ORIGIN to the separate HTTPS share hostname.');
    }
    if (!await env.ARTIFACTS.head(id)) throw new ApiError(404, 'PDF not found.');
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const published = await db.prepare(`
      UPDATE artifact_revisions SET share_hash = ?
      WHERE company_id = ? AND id = ? AND approved_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM outreach_cases WHERE company_id = ? AND qualified_at IS NOT NULL AND status != 'skipped'
      ) RETURNING id
    `).bind(await digestText(token), companyId, id, companyId).first();
    if (!published) throw new ApiError(409, 'Approve this PDF before sharing it.');
    return json({ id, url: new URL(`/share/${token}`, publicOrigin).href });
  }
  if (id && action === 'share' && method === 'DELETE') {
    await db.prepare('UPDATE artifact_revisions SET share_hash = NULL WHERE company_id = ? AND id = ?').bind(companyId, id).run();
    return json({ ok: true });
  }
  throw new ApiError(405, 'Method not allowed.');
}
