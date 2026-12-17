interface CloudflareEnv {
  HYPERDRIVE: {
    connectionString: string
  }
  PAYLOAD_DATABASE_DRIVER: 'neon'
  R2: R2Bucket
  ASSETS: Fetcher
  PAYLOAD_SECRET: string
  REGISTRATION_FINGERPRINT_KEY_K1: string
}

declare namespace NodeJS {
  interface ProcessEnv {
    CLOUDFLARE_ENV?: string
    PAYLOAD_SECRET?: string
  }
}
