import { z } from 'zod';

export const fundingSyncReceipt = z.object({
  casesAdded: z.number().int().nonnegative(),
  roundsRead: z.number().int().nonnegative(),
  refreshedCompanyIds: z.array(z.string().min(1).max(128)),
});
export const qualification = z.object({ qualified: z.boolean() });
export const artifactRevision = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  filename: z.string(),
  approved: z.boolean(),
  shared: z.boolean(),
});
export const artifactList = z.array(artifactRevision);
export const artifactLink = z.object({ url: z.url(), id: artifactRevision.shape.id });
export const ok = z.object({ ok: z.literal(true) });
