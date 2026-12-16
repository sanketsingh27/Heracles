import { z } from 'zod';
import type { IntegrationEnv } from './env';

const header = z.object({ alg: z.literal('RS256'), kid: z.string() });
const claims = z.object({ iss: z.string(), aud: z.array(z.string()), email: z.email(), exp: z.number(), nbf: z.number().optional(), type: z.literal('app') });
const jwks = z.object({ keys: z.array(z.object({ kid: z.string(), kty: z.literal('RSA'), n: z.string(), e: z.string() })) });

export function localWorkspace(url: URL, env: IntegrationEnv) {
  return !env.OPERATOR_ORIGIN && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
}

export async function operatorAllowed(request: Request, url: URL, env: IntegrationEnv) {
  if (localWorkspace(url, env)) return true;
  if (url.protocol !== 'https:' || url.origin !== env.OPERATOR_ORIGIN || !env.ACCESS_AUD) return false;
  const issuer = env.ACCESS_TEAM_DOMAIN;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!issuer || !/^https:\/\/[\w-]+\.cloudflareaccess\.com$/.test(issuer) || !token || token.length > 16_384) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [h, p, sig] = parts;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const { kid } = header.parse(JSON.parse(decoder.decode(decode(h))));
    const payload = claims.parse(JSON.parse(decoder.decode(decode(p))));
    const now = Date.now() / 1000;
    if (payload.iss !== issuer || !payload.aud.includes(env.ACCESS_AUD) || payload.exp <= now || (payload.nbf ?? 0) > now) return false;
    const response = await fetch(`${issuer}/cdn-cgi/access/certs`, {
      cf: { cacheEverything: true, cacheTtl: 300 }, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const key = jwks.parse(await response.json()).keys.find(item => item.kid === kid);
    if (!key) return false;
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const publicKey = await crypto.subtle.importKey('jwk', key, algorithm, false, ['verify']);
    return await crypto.subtle.verify(algorithm.name, publicKey, decode(sig), new TextEncoder().encode(`${h}.${p}`));
  } catch {
    return false;
  }
}
