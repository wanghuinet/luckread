# FinancingSoft source recovery and separation inventory

Status: **SOURCE RECOVERY INCOMPLETE — NO APPLICATION CODE MOVED OR DELETED**

Baseline inspected: `main` at `f2402b5ed5eac8d108f19b0b7aeae158dbab1bc7`.

## Findings

A recursive tree scan of the baseline (4,567 entries) found no `financing/` application source, and no paths named for investor verification, investor reputation, investor discovery, or an investor mini-program. The only existing `financing/` proposal was PR #2678's placeholder.

The repository does contain other code with similar names, but it is not safe to classify it as FinancingSoft application code:

- `packages/miniapp-sdk`, `packages/miniapp-cli`, and mini-app manifest validation are LuckRead's developer mini-app platform/runtime infrastructure.
- `contracts/database/neon-finance-independent-project-target.v1.json`, `scripts/neon/d1-04-independent/*`, and `neon-finance-* ` workflows are database-target/migration tooling, not investor-facing mini-program code.
- W02 identity/registration and public-profile APIs are shared LuckRead account infrastructure.
- W05 follow, feed, comments, reactions, notifications, and messaging are LuckRead social infrastructure.
- W07 subscription/payment/ledger capabilities are LuckRead commerce infrastructure.

## PR/source leads reviewed

These PRs are not to be moved wholesale; their titles and diffs indicate shared LuckRead platform work:

- #2675, #2671, #2653, #2652, #2648, #2647: W02 auth, registration, risk and ingress.
- #2636, #2635, #2634, #2633: W02 identity/public-profile authority.
- #2028: W05 messaging.
- #2364, #2362, #2354, #2337, #2336, #2332, #2328, #2324, #2322, #2321, #2313, #2312, #2310, #2308: LuckRead APP/H5 social/feed/comment UX and behavior.
- #2658–#2665 and #2669: LuckRead developer mini-app platform/runtime and developer-app identity.
- #2582–#2586: independent Finance Neon target/schema work; not evidence of an investor mini-program.

## Safety decision

No application files are copied into this directory because no candidate has been proven to belong exclusively to FinancingSoft. No files are deleted or modified in the LuckRead application, workers, database schemas, migrations, or runtime configuration.

A valid code backup requires a traceable source PR/branch and exact changed-file patches. Before removal, each candidate must be copied with its source path, original commit/PR, license, dependencies, tests, and configuration; then independently built/tested from `financing/`. Only after that evidence passes can the original source be removed. Shared W01/W02/W03/W05/W07 interfaces and data ownership must remain intact.
