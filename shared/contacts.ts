import { z } from 'zod';

export const contact = z.object({
  name: z.string().min(1),
  role: z.string().min(1),
  email: z.email(),
  profileUrl: z.url().refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'linkedin.com' || url.hostname === 'www.linkedin.com') && /^\/in\/[^/]+\/?$/.test(url.pathname);
  }),
  verifiedAt: z.iso.datetime(),
});

export type Contact = z.infer<typeof contact>;
