import { z } from 'zod';

export const PAGE_SIZE = 25;
export const JOB_COST_USD = 0.00196;
export const employmentTypes = ['full-time', 'part-time', 'contract', 'temporary', 'internship'] as const;
export const jobRoleTitles = z.array(z.string().trim().min(1).max(200)).max(150);
export const cityOption = z.object({ name: z.string().min(1).max(100), aliases: z.array(z.string()) });
export const savedCityOptions = z.object({ cities: z.array(cityOption) });

export const jobsSearchFilters = z.object({
  fromDate: z.iso.date(),
  toDate: z.iso.date(),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).default('IN'),
  company: z.string().trim().max(200).default(''),
  title: z.string().trim().max(200).default(''),
  employmentType: z.enum(['', ...employmentTypes]).default(''),
}).refine(filters => filters.fromDate <= filters.toDate, 'The start date must be on or before the end date.');

const jobSummary = z.object({
  id: z.string().min(1),
  title: z.string(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  postedOn: z.iso.date(),
  status: z.enum(['active', 'closed']),
  employmentTypes: z.array(z.string()),
});

export const jobListing = jobSummary.extend({
  applyUrl: z.string().nullable(),
  description: z.string().nullable(),
  salary: z.string().nullable(),
});

const indiaPlaceMention = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['work', 'mention']), place: z.string(), evidence: z.string() }),
  z.object({ kind: z.literal('remote-india'), evidence: z.string() }),
]);

export const jobListingDetail = jobListing.extend({ indiaPlaces: z.array(indiaPlaceMention) });

export const jobsPage = z.object({
  jobs: z.array(jobSummary),
  source: z.enum(['api', 'sql']),
  page: z.number().int().nonnegative(),
  nextPage: z.number().int().nonnegative().nullable(),
  total: z.number().int().nonnegative().nullable(),
  fetched: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().nullable(),
});

export type JobSearchFilters = z.infer<typeof jobsSearchFilters>;
export type JobListing = z.infer<typeof jobListing>;
export type JobListingDetail = z.infer<typeof jobListingDetail>;
export type IndiaPlaceMention = z.infer<typeof indiaPlaceMention>;
export type JobsPage = z.infer<typeof jobsPage>;
export type CityOption = z.infer<typeof cityOption>;
