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

/**
 * Keep Better Auth's generated DDL aligned with the existing W02 migration
 * owner: migration 0008 already creates the unique username constraint.
 * The official plugin still performs adapter uniqueness checks at signup;
 * PostgreSQL's existing unique constraint remains the race-safe authority.
 */
export function createLuckReadUsernamePlugin<T extends object>(
  factory: (options: typeof LUCKREAD_USERNAME_PLUGIN_OPTIONS) => T,
): T {
  const plugin = factory(LUCKREAD_USERNAME_PLUGIN_OPTIONS)
  const typed = plugin as T & {
    schema?: {
      user?: {
        fields?: Record<string, unknown>
        [key: string]: unknown
      }
      [key: string]: unknown
    }
  }
  const fields = typed.schema?.user?.fields
  const usernameField = fields?.username
  if (!typed.schema || !typed.schema.user || !fields ||
      !usernameField || typeof usernameField !== 'object') {
    throw new Error('Better Auth username plugin schema is incompatible with the W02 adapter')
  }

  const schema = {
    ...typed.schema,
    user: {
      ...typed.schema.user,
      fields: {
        ...fields,
        username: {
          ...(usernameField as Record<string, unknown>),
          unique: false,
        },
      },
    },
  }
  return Object.assign({}, plugin, { schema }) as T
}
