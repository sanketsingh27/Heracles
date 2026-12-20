import { z } from 'zod';
import { PAGE_SIZE } from './job-listings';

export const FIT_BATCH_SIZE = PAGE_SIZE;
export const FIT_RESUME_LIMIT = 12_000;

export const resumeInput = z.strictObject({
  text: z.string().trim().min(1, 'Paste your résumé text.').max(FIT_RESUME_LIMIT),
});
const savedResume = z.strictObject({ id: z.uuid(), text: z.string() });
export type SavedResume = z.infer<typeof savedResume>;
export const resumeResponse = z.strictObject({ resume: savedResume.nullable() });

export const fitInput = z.strictObject({
  resumeId: z.uuid(),
  listingIds: z.array(z.string().min(1).max(512)).min(1).max(FIT_BATCH_SIZE)
    .refine(ids => new Set(ids).size === ids.length, 'Select each job only once.'),
});

const fitDecision = z.enum(['strong', 'possible', 'skip']);
const fitExplanation = z.strictObject({ decision: fitDecision, reason: z.string().trim().min(1).max(400) });
const fitResult = fitExplanation.extend({ listingId: z.string().min(1) });
export const fitJudgments = z.strictObject({
  judgments: z.array(fitExplanation.extend({ index: z.number().int().nonnegative() })).min(1).max(FIT_BATCH_SIZE),
});
export const fitResponse = z.strictObject({ results: z.array(fitResult).min(1).max(FIT_BATCH_SIZE) });
export type FitResult = z.infer<typeof fitResult>;
