import { z } from 'zod';
import { PAGE_SIZE } from './job-listings';

export const FIT_BATCH_SIZE = PAGE_SIZE;
export const FIT_RESUME_LIMIT = 12_000;

export const fitInput = z.strictObject({
  resume: z.string().trim().min(1, 'Paste your résumé to rank these jobs.').max(FIT_RESUME_LIMIT),
  listingIds: z.array(z.string().min(1).max(512)).min(1).max(FIT_BATCH_SIZE)
    .refine(ids => new Set(ids).size === ids.length, 'Select each job only once.'),
});

const fitDecision = z.enum(['strong', 'possible', 'skip']);
const fitExplanation = z.strictObject({ decision: fitDecision, reason: z.string().trim().min(1).max(400) });
const fitResult = fitExplanation.extend({ listingId: z.string().min(1) });
export const fitJudgments = z.array(fitExplanation.extend({ index: z.number().int().nonnegative() })).min(1).max(FIT_BATCH_SIZE);

const id = z.uuid();
export const fitRun = z.discriminatedUnion('status', [
  z.object({ id, status: z.literal(['queued', 'running']) }),
  z.object({ id, status: z.literal('completed'), results: z.array(fitResult).min(1).max(FIT_BATCH_SIZE) }),
  z.object({ id, status: z.literal('failed'), error: z.string() }),
]);
export type FitResult = z.infer<typeof fitResult>;
