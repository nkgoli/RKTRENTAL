import { isSandboxEnabled } from '@/lib/providers/sandbox';

type Environment = Record<string, string | undefined>;

/** The address that a request came to, as its browser sees it. */
export function originOf(request: Headers): string | null {
  const host = request.get('host');
  const scheme = request.get('x-forwarded-proto')?.split(',')[0].trim() || 'http';
  return request.get('origin') ?? (host ? `${scheme}://${host}` : null);
}

/**
 * The address links in emails start with. `ROCKETRENTAL_APP_URL` decides. A sandbox without one uses
 * the address the request came from: anyone can claim one of those, so unless the request is from
 * somebody signed in, only this computer's own counts.
 */
export function publicOrigin(
  requestOrigin: string | null,
  { env = process.env, signedIn = false }: { env?: Environment; signedIn?: boolean } = {},
): string {
  const configured = env.ROCKETRENTAL_APP_URL;
  const sandbox = isSandboxEnabled(env);
  const value = configured || (sandbox ? requestOrigin : null);
  if (!value) throw new Error('The address for links in emails is not set');
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const asked = !configured && signedIn;
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && sandbox && (local || asked))) ||
    (!configured && !local && !asked)
  )
    throw new Error('The address for links in emails is not set');
  return url.origin;
}
