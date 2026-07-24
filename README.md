# Barbershop Booking SaaS

Multi-tenant booking system for Czech barbershops.

## Requirements

- Node.js 22
- pnpm 11.9.0
- PostgreSQL 16

## Local setup

1. Copy `.env.example` to `.env` and fill in the values.
2. Install dependencies with `pnpm install`.
3. Start PostgreSQL with `pnpm db:up`.
4. Apply migrations with `pnpm db:migrate`.
5. Load development data with `pnpm db:seed`.
6. Start the development server with `pnpm dev`.
7. Open `http://pepa.localhost:3000`.

## Quality checks

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Integration tests require the local PostgreSQL container to be running and
seeded.

Development follows the phased checkpoints in the product specification.
