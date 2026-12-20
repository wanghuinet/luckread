import {
  isValidRegistrationUsername,
  normalizeUsernameForStorage,
} from './username-policy.js'

/**
 * Options for the official Better Auth v1.7.30 Username plugin.
 * The existing user.additionalFields.username remains the schema source so
 * the historically applied Better Auth core DDL stays byte-for-byte stable.
 */
export const LUCKREAD_USERNAME_PLUGIN_OPTIONS = {
  minUsernameLength: 6,
  maxUsernameLength: 32,
  usernameValidator: isValidRegistrationUsername,
  usernameNormalization: normalizeUsernameForStorage,
  validationOrder: { username: 'post-normalization' },
  immutableUsername: true,
  displayUsername: false,
} as const

export const LUCKREAD_DISABLED_USERNAME_ENDPOINTS = [
  '/is-username-available',
  '/sign-in/username',
] as const

/**
 * Reuse the official plugin's validation/hooks without merging a second
 * username schema into the already-applied W02 user table definition.
 */
export function createLuckReadUsernamePlugin<T extends object>(
  factory: (options: typeof LUCKREAD_USERNAME_PLUGIN_OPTIONS) => T,
): T {
  const plugin = factory(LUCKREAD_USERNAME_PLUGIN_OPTIONS)
  return Object.assign({}, plugin, { schema: undefined }) as T
}
