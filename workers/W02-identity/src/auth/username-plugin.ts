import { username } from 'better-auth/plugins'
import {
  isValidRegistrationUsername,
  normalizeUsernameForStorage,
} from './username-policy.js'

export const LUCKREAD_DISABLED_USERNAME_ENDPOINTS = [
  '/is-username-available',
  '/sign-in/username',
] as const

/**
 * Reuse Better Auth's username schema, sign-up validation and normalization.
 * W02 remains the registration command authority; username-change stays on its
 * dedicated rate-limited W02 operation, so Better Auth username mutation is disabled.
 */
export function createLuckReadUsernamePlugin() {
  return username({
    minUsernameLength: 6,
    maxUsernameLength: 32,
    usernameValidator: isValidRegistrationUsername,
    usernameNormalization: normalizeUsernameForStorage,
    validationOrder: { username: 'post-normalization' },
    immutableUsername: true,
    displayUsername: false,
  })
}
