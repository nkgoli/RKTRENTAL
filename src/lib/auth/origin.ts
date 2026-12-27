export function isSameOrigin(origin: string, requestOrigin: string): boolean {
  try {
    return new URL(origin).origin === new URL(requestOrigin).origin;
  } catch {
    return false;
  }
}

export function isAllowedRequestOrigin(
  origin: string,
  requestOrigin: string,
  requestHost?: string | null,
  forwardedProtocol?: string | null,
): boolean {
  const acceptedOrigins = [requestOrigin];
  if (requestHost) {
    try {
      acceptedOrigins.push(`${new URL(requestOrigin).protocol}//${requestHost}`);
    } catch {
      return false;
    }
    if (forwardedProtocol && /^https?$/i.test(forwardedProtocol))
      acceptedOrigins.push(`${forwardedProtocol.toLowerCase()}://${requestHost}`);
  }
  return acceptedOrigins.some((candidate) => isSameOrigin(origin, candidate));
}
