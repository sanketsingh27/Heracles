import { z } from 'zod';

const text = z.string().trim().min(1).max(12000);
export const evidence = z.object({
  url: z.url().max(2048).refine((value) => ['http:', 'https:'].includes(new URL(value).protocol)),
  excerpt: z.string().trim().min(1).max(8000),
}).strict();
export const jobInput = z.object({
  kind: z.enum(['research', 'artifact']),
  brief: text,
  evidence: z.array(evidence).min(1).max(12),
}).strict();
export const jobResult = z.object({
  title: z.string().trim().min(1).max(200),
  summary: text,
  claims: z.array(z.object({
    text: text,
    evidenceIndexes: z.array(z.number().int().nonnegative()).min(1).max(12),
  }).strict()).min(1).max(30),
}).strict();
export const jobSummary = jobInput.extend({
  id: z.string(),
  status: z.enum(['queued', 'running', 'completed', 'failed']),
  result: jobResult.nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});
export const jobList = z.array(jobSummary);
export type JobResult = z.infer<typeof jobResult>;
