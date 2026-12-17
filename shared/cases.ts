import { z } from 'zod';

const id = z.string().trim().min(1).max(128);
const shortText = z.string().trim().min(1).max(160);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM for the funding month.');
export const maxImportBytes = 256 * 1024;
export const founderProfile = z.object({
  name: shortText,
  linkedin: z.string().trim().max(512).nullable(),
});

const company = z.object({
  companyId: id,
  company: shortText,
  website: z.string().trim().max(512).nullish(),
  sector: shortText.nullish(),
  description: z.string().trim().max(8192).nullish(),
  companyLinkedin: z.string().trim().max(512).nullish(),
  founderProfiles: z.array(founderProfile).nullish(),
});

const round = z.object({
  roundId: id,
  companyId: id,
  date: month,
  stage: shortText,
  amountUsd: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).nullish(),
});

export const fundingBatch = z.object({
  companies: z.array(company).min(1).max(250),
  rounds: z.array(round).min(1).max(250),
}).superRefine(({ companies, rounds }, ctx) => {
  const companyIds = new Set<string>();
  for (const [index, { companyId }] of companies.entries()) {
    if (companyIds.has(companyId)) {
      ctx.addIssue({ code: 'custom', path: ['companies', index, 'companyId'], message: 'Duplicate company ID.' });
    }
    companyIds.add(companyId);
  }
  const roundIds = new Set<string>();
  for (const [index, { roundId, companyId }] of rounds.entries()) {
    if (!companyIds.has(companyId)) {
      ctx.addIssue({ code: 'custom', path: ['rounds', index, 'companyId'], message: `Include company ${companyId} in this import.` });
    }
    if (roundIds.has(roundId)) {
      ctx.addIssue({ code: 'custom', path: ['rounds', index, 'roundId'], message: 'Duplicate round ID.' });
    }
    roundIds.add(roundId);
  }
});

export const caseSummary = z.object({
  companyId: id,
  name: shortText,
  website: z.string().nullable(),
  sector: z.string().nullable(),
  description: z.string().nullable(),
  companyLinkedin: z.string().nullable(),
  founders: z.array(founderProfile),
  roundMonth: month,
  stage: shortText,
  amountUsd: z.number().nullable(),
  status: z.enum(['needs_research', 'skipped']),
});

export const caseList = z.array(caseSummary);
export const importReceipt = z.object({ casesAdded: z.number().int().nonnegative(), roundsRead: z.number().int().positive() });
export type FundingBatch = z.infer<typeof fundingBatch>;
export type CaseSummary = z.infer<typeof caseSummary>;
