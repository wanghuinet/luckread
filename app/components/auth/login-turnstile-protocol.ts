const LOGIN_TURNSTILE_MESSAGE_ORIGIN = 'https://luckread.com';

const LOGIN_TURNSTILE_NAVIGATION_ORIGINS = new Set([
  LOGIN_TURNSTILE_MESSAGE_ORIGIN,
  'https://challenges.cloudflare.com',
]);

export type LoginTurnstileMessage =
  | { type: 'token'; token: string }
  | { type: 'expired' }
  | { type: 'error' };

/** The top-level HTML document is hosted by LuckRead; the challenge runs in a cross-origin iframe. */
export function isAllowedLoginTurnstileNavigation(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return (url.protocol === 'about:' && url.href === 'about:blank') ||
      LOGIN_TURNSTILE_NAVIGATION_ORIGINS.has(url.origin);
  } catch {
    return false;
  }
}

/** Only messages relayed by the LuckRead top-level document may reach the native bridge. */
export function parseLoginTurnstileMessage(
  sourceUrl: string,
  rawData: string,
): LoginTurnstileMessage {
  try {
    if (new URL(sourceUrl).origin !== LOGIN_TURNSTILE_MESSAGE_ORIGIN || rawData.length > 4096) {
      return { type: 'error' };
    }
    const value: unknown = JSON.parse(rawData);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { type: 'error' };
    }
    const payload = value as Record<string, unknown>;
    if (payload.type === 'token' && typeof payload.token === 'string' &&
        payload.token.length > 0 && payload.token.length <= 2048) {
      return { type: 'token', token: payload.token };
    }
    if (payload.type === 'expired') return { type: 'expired' };
    return { type: 'error' };
  } catch {
    return { type: 'error' };
  }
}
