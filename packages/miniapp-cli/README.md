# LuckRead MiniApp CLI (local P0)

Run from the repository root with Node.js 24 or newer:

- `npm run miniapp:cli -- create <project-name> [destination]`
- `npm run miniapp:cli -- validate [manifest.json]`
- `npm run miniapp:cli -- build [project-directory]`
- `npm run miniapp:cli -- doctor [manifest.json]`

The build command validates the manifest, rejects symbolic links and unsupported filesystem entries, enforces the manifest's local source-byte budget, and creates a deterministic USTAR/GZIP archive with a SHA-256 digest. Build output is written under `.lr/build` and excluded from subsequent packages.

This is a local developer-tooling foundation only. It does not upload artifacts, issue platform signatures, scan dependencies, submit reviews, publish releases, or prove Runtime launch. Starter budgets are local defaults and are not platform-issued production quotas. The CLI deliberately does not fabricate platform API endpoints.
