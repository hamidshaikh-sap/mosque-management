# 0002: Pinned versions that work together

**Status:** accepted, 29 December 2026

The newest release of each package does not work with the newest release of every other. These pins differ from "latest" on purpose.

| Package           | Pin      | Reason                                                                         |
| ----------------- | -------- | ------------------------------------------------------------------------------ |
| TypeScript        | 6.0.3    | `typescript-eslint` and Next.js lint rules need a version below 6.1            |
| nestjs-zod        | not used | It supports NestJS 11 at most. Validation uses the Zod route table directly    |
| Drizzle ORM       | 0.45.4   | 1.0 is still a release candidate. Forced row security is in hand-written SQL   |
| typescript-eslint | 8.77.0   | Newer builds were less than a day old, and the supply-chain rule refuses those |

`pnpm-workspace.yaml` refuses any package published in the last 24 hours. Do not add exceptions; pin an older release.
