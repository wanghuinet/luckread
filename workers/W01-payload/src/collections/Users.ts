import type { CollectionConfig } from 'payload'

import { betterAuthPayloadStrategy } from '@/auth/better-auth-payload-strategy'
import { payloadAdminOnly } from '@/auth/payload-admin-access'

/**
 * Transitional, read-only Payload projection retained for content relations and
 * legacy documents. W02 / Better Auth is the only account and profile authority.
 * Do not add account mutations, username history hooks or authentication state
 * to this collection.
 */
export const Users: CollectionConfig = {
  slug: 'users',
  admin: { useAsTitle: 'email' },
  auth: {
    // W02 owns password recovery. Disable Payload's reset-request timestamp field;
    // the Neon adapter supplies the legacy text column exactly once.
    forgotPassword: { minRequestInterval: 0 },
    disableLocalStrategy: {
      enableFields: true,
      optionalPassword: true,
    },
    strategies: [betterAuthPayloadStrategy],
  },
  access: {
    create: () => false,
    read: payloadAdminOnly,
    update: () => false,
    delete: () => false,
    admin: payloadAdminOnly,
  },
  fields: [
    { name: 'identityId', type: 'text', required: false, unique: true, index: true, admin: { readOnly: true } },
    {
      name: 'username',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { readOnly: true },
      validate: (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9]{6,32}$/.test(value.trim()) ? true : 'Invalid username',
    },
    { name: 'displayName', type: 'text', admin: { readOnly: true } },
    { name: 'bio', type: 'textarea', admin: { readOnly: true } },
    { name: 'avatar', type: 'text', admin: { readOnly: true } },
    { name: 'locale', type: 'text', defaultValue: 'en-US', admin: { readOnly: true } },
    { name: 'timezone', type: 'text', defaultValue: 'UTC', admin: { readOnly: true } },
  ],
  versions: false,
}
