import { apiRequest, createIdempotencyKey } from './api-client';
import { AUTH_REGISTRATION_POLICY_VERSION } from './auth-registration-policy';

export type AuthFlowApiError = {
  code?: string;
  detail?: string;
  title?: string;
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  requestId?: string;
};

export type RegistrationResponse = {
  userId: string;
  accountState: 'PENDING_VERIFICATION';
  requestId?: string;
};

export type RegistrationInput = {
  email: string;
  username: string;
  password: string;
  challengeToken: string;
  idempotencyKey?: string;
};

export function normalizeAuthEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidAuthEmail(value: string): boolean {
  const email = normalizeAuthEmail(value);
  return email.length > 0 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function isValidAuthUsername(value: string): boolean {
  return /^[A-Za-z0-9]{6,32}$/.test(value.trim());
}

export function countAuthPasswordCodePoints(value: string): number {
  return Array.from(value).length;
}

export function isValidAuthPassword(value: string): boolean {
  const length = countAuthPasswordCodePoints(value);
  return length >= 15 && length <= 128;
}

/** Uses the existing W01 registration contract and the canonical consent policy. */
export function registerWithEmail(input: RegistrationInput) {
  const idempotencyKey = input.idempotencyKey?.trim() || createIdempotencyKey();
  return apiRequest<RegistrationResponse | AuthFlowApiError>('/auth/register', {
    method: 'POST',
    auth: false,
    identityAuthority: true,
    idempotencyKey,
    headers: { 'x-captcha-response': input.challengeToken },
    body: JSON.stringify({
      identityType: 'email',
      identity: normalizeAuthEmail(input.email),
      credential: input.password,
      username: input.username.trim(),
      consent: {
        purpose: 'ACCOUNT_REGISTRATION',
        policyVersion: AUTH_REGISTRATION_POLICY_VERSION,
      },
    }),
  });
}

/** Public, rate-limited W01 entry for requesting or resending an email verification message. */
export function requestEmailVerification(identity: string) {
  return apiRequest<null | AuthFlowApiError>('/auth/verification/send', {
    method: 'POST',
    auth: false,
    identityAuthority: true,
    idempotencyKey: false,
    body: JSON.stringify({ identity: normalizeAuthEmail(identity) }),
  });
}

/** Public W01 recovery request. Its success message must not disclose account existence. */
export function requestPasswordRecovery(identifier: string) {
  return apiRequest<null | AuthFlowApiError>('/auth/password/reset/request', {
    method: 'POST',
    auth: false,
    identityAuthority: true,
    idempotencyKey: false,
    body: JSON.stringify({ identifier: normalizeAuthEmail(identifier) }),
  });
}

export function readAuthApiErrorCode(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const payload = value as AuthFlowApiError;
  const code = payload.code ?? payload.error?.code;
  return typeof code === 'string' && /^[A-Z0-9_.-]{1,80}$/i.test(code) ? code.toUpperCase() : undefined;
}

export function readAuthApiErrorMessage(value: unknown, fallback: string): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
  const payload = value as AuthFlowApiError;
  const message = payload.detail ?? payload.error?.message;
  return typeof message === 'string' && message.trim() ? message : fallback;
}
