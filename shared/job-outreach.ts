import { z } from 'zod';
import { contact } from './contacts';

export const outreachAddress = z.email().max(254).refine(value => !/[\r\n]/.test(value));
export const outreachDomain = z.string().trim().toLowerCase().transform(value => value.replace(/^www\./, '')).pipe(z.string().max(253).regex(
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
  'Enter the official employer domain, without a path.',
));
const listingId = z.string().min(1).max(1000);
export const outreachDraft = z.object({
  subject: z.string().max(200).refine(value => !/[\x00-\x1f\x7f]/.test(value), 'Use one line for the subject.'),
  body: z.string().max(12_000),
});
export const prepareOutreachInput = z.object({ listingId }).strict();
export const outreachRevision = z.object({ revision: z.uuid() }).strict();
export const outreachContactInput = outreachRevision.extend({ domain: outreachDomain });
export const editOutreachInput = outreachRevision.extend(outreachDraft.shape).strict();
export const outreachInstructionLimit = 1000;
export const regenerateOutreachInput = outreachRevision.extend({
  instructions: z.string().trim().max(outreachInstructionLimit).optional(),
});
export const outreachWallTime = z.object({
  date: z.iso.date(), time: z.iso.time({ precision: -1 }), zone: z.string().trim().min(1).max(100),
});
export const outreachSchedule = outreachWallTime.extend({ sendAt: z.number().int(), offsetMinutes: z.number().int() }).strict();
export const outreachApproval = editOutreachInput.extend({
  sender: outreachAddress,
  recipient: outreachAddress,
  schedule: outreachSchedule,
}).strict();

const item = z.object({
  ...editOutreachInput.shape,
  listingId,
  jobTitle: z.string(),
  company: z.string(),
  domain: outreachDomain.nullable(),
  applyUrl: z.string().nullable(),
  contact: contact.nullable(),
  notice: z.string().nullable(),
});
const approved = item.extend({ approval: outreachApproval, contact, domain: outreachDomain });
export const outreachItem = z.discriminatedUnion('status', [
  item.extend({ status: z.enum(['draft', 'cancelled']), approval: z.null() }),
  approved.extend({ status: z.enum(['scheduled', 'sending']) }),
  approved.extend({ status: z.literal('blocked'), reason: z.string() }),
  approved.extend({ status: z.literal('needs_review'), reason: z.string() }),
  approved.extend({ status: z.literal('sent'), sentAt: z.number().int(), gmailId: z.string().min(1) }),
  approved.extend({ status: z.literal('confirmed'), confirmedAt: z.number().int() }),
]);
export const outreachList = z.object({ sender: outreachAddress.nullable(), lookupEnabled: z.boolean(), items: z.array(outreachItem) });
export const outreachResult = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('ready'), item: outreachItem }),
  z.object({ outcome: z.literal('unavailable'), message: z.string() }),
]);

export type OutreachItem = z.infer<typeof outreachItem>;
export type OutreachWallTime = z.infer<typeof outreachWallTime>;
export type OutreachSchedule = z.infer<typeof outreachSchedule>;
export type Approval = z.infer<typeof outreachApproval>;
