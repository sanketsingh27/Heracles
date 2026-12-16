import { z } from 'zod';

const draftRef = z.object({ id: z.string().min(1), threadId: z.string().min(1) });
export const mailboxDraft = z.object({ draft: draftRef.nullable() });
export const mailboxThread = z.object({
  thread: z.object({
    id: z.string().min(1),
    messages: z.array(z.object({
      id: z.string().min(1),
      sent: z.boolean(),
      from: z.string().max(512).nullable(),
      date: z.string().max(128).nullable(),
      subject: z.string().max(512).nullable(),
    })).max(100),
  }).nullable(),
});
