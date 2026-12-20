import {
  isValidRegistrationUsername,
  normalizeUsernameForStorage,
} from './username-policy.js'

/**
 * Options for the official Better Auth v1.7.30 Username plugin.
 * The plugin itself is instantiated only in better-auth.ts, the approved
 * provider-adapter boundary for Better Auth package imports.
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
