# Barbershop Booking SaaS

Multi-tenant booking system for Czech barbershops.

## Requirements

- Node.js 22
- pnpm 11.9.0
- PostgreSQL 16

## Local setup

1. Copy `.env.example` to `.env.local` and fill in the values.
2. Install dependencies with `pnpm install`.
3. Start the development server with `pnpm dev`.
4. Open `http://localhost:3000`.

## Quality checks

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Development follows the phased checkpoints in the product specification. Phase 0
contains infrastructure only; product and data-model work starts in Phase 1.
