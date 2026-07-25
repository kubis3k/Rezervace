# FLOW STATE

## Aktuální úkol
- cíl: VERIFIKACE přebíraného projektu podle `docs/HANDOFF.md` §8. Žádná změna kódu, nezakládat Fázi 6.
- tier: T3 (průzkum neznámé codebase proti 63 uzavřeným rozhodnutím)
- status: running

## Kde jsme skončili (checkpoint)
- poslední dokončený krok: Fáze 6a zahájena. Zadání v `docs/PHASE-6A.md`, plán v `.claude/state/plan-6a.md` (9 inkrementů), prerequisites §0 všech 9 potvrzeno, HANDOFF opraven na v1.1.
- rozpracovaný soubor + řádek: **I1 napsaný, NEOVĚŘENÝ.** `prisma/schema.prisma:127` (lastActiveAt), `prisma/migrations/20260725210000_add_membership_last_active/`, `src/server/db/prisma.ts` (withUserTransaction), `prisma/seed.mjs` (8 členství), `tests/adminSession.test.ts`, `docs/DECISIONS.md` v2026-07-25.2.
- další krok: **nahodit Docker Desktop ručně**, pak `pnpm db:up && pnpm prisma migrate deploy && pnpm db:seed && pnpm test`. Až bude zeleno, I1 je hotový → pokračovat I2 (Auth.js v5, magic link přes NotificationService).

## Rozhodnutí uživatele k fázi 6a (2026-07-25)
- K6 → **autorizována RLS policy** `membership_self_read` (nad rámec §2.4). Zapsáno v DECISIONS.md.
- K1 → **autorizováno přidat trojici** `CONFIRMED:COMPLETED:STAFF` do `transitions.ts` (patří do I5/I9, nad rámec §9/15).
- K3+K4 → **autorizován actor-aware parametr** v `rescheduleBooking`: STAFF přeskočí lead time/horizont a zachová `priceCzk` z původní rezervace (patří do I4, nad rámec §7.3).
- HANDOFF rozhodnutí 35 → převzata verze ze zipu, přeformulována podle reality, bump na v1.1. HOTOVO.

## Mapa poznání (co víme o codebase)
- `src/lib/availability/compute.ts`: čisté jádro slotování, `gridOrigin` param na ř. 89
- `src/lib/availability/resolve.ts:503`: gridOrigin = firstWorkInterval.start - openLocalMinutes*60_000 → SPRÁVNĚ dle HANDOFF §5.2/7
- `src/lib/availability/workSchedule.ts:19`: `resolveWorkWindows` — exkluzivní kaskáda priority, řadí okna (§5.2/8,9,10 OK)
- `src/server/booking/validateRescheduleSlot.ts:117`: druhé místo s gridOrigin výpočtem
- `src/env.ts`: hard-fail jen na VERCEL_ENV=production + chybějící Upstash; DATABASE_URL/AUTH_SECRET nevaliduje
- `vitest.config.ts`: DATABASE_URL míří na localhost:55432, `AVAILABILITY_CACHE_DISABLED=true`, e2e vyloučeno
- `prisma/schema.prisma`: datasource url=DATABASE_URL, directUrl=MIGRATION_DATABASE_URL
- 3 migrace: init, add_idempotency_and_reschedule_link, add_notification_delivery_tracking

## Rozhodnutí (append-only)
- [2026-07-25] Verifikace běží proti živé DB `rezervacnisystem-postgres-1` na portu 55432 (běžela už před začátkem).
- [2026-07-25] EXCLUDE probe se dělá v transakcích s ROLLBACK, aby v dev DB nezůstal odpad.
- [2026-07-25] Lokální `.env` vytvořen kopií `.env.example` (gitignorováno) — bez něj neběží prisma CLI.

## Výsledek verifikace (§8)
- typecheck ✅ · lint ✅ · test ✅ 139/139 (28 souborů) · test:tz ✅ 3 zóny × 18 identicky · build ✅ (jen prettier peer warning)
- `prisma migrate status` ✅ 3 migrace, "Database schema is up to date!"
- EXCLUDE `appointment_no_overlap` ✅ existuje i reálně odmítá: overlap → 23P01, buffer-zóna → 23P01, CANCELLED overlap → přijat. Testováno přes psql v transakcích s ROLLBACK, 0 zbytků.
- DB: `booking_app` bez BYPASSRLS a bez superuser ✅; 12 tenantních tabulek má FORCE RLS ✅

## Otevřené otázky / blokery
- BLOKER: push na https://github.com/kubis3k/Rezervace nelze dokončit — v session nejsou GitHub credentials a nelze interaktivně vyzvat. Remote `origin` nastaven, commit `f4532da` připraven.
- NÁLEZ A (vysoká): `docs/SPEC.md:526` + `:537` nesou STAROU (rozbitou) definici `gridOrigin` = "UTC instant lokální půlnoci". Kód i HANDOFF/PHASE-2/DECISIONS mají novou. SPEC neopraven → past pro dalšího agenta.
- NÁLEZ B (vysoká): `scripts/test-timezones.mjs:15` spouští jen `compute.test.ts`; PHASE-2.md §4 žádá "spusť celou suite" ve 3 zónách. `resolve.ts` (kde se gridOrigin reálně počítá) není pod cizí TZ testován.
- NÁLEZ C (vysoká): `PUBLIC_APP_URL` (`dispatcher.ts:52`) má tichý fallback na `http://localhost:3000`, chybí v `.env.example` i v `src/env.ts` → management odkazy v produkci mohou vést na localhost.
- NÁLEZ D (střední): `markCriticalFailure.ts:27-38` neposílá tenantovi telefon klienta → porušuje §5.7/47, alert je neakční.
- NÁLEZ E (střední): `rescheduleBooking.ts:167` hodí `SLOT_INVALID` bez `alternatives`; §5.4/23 žádá alternativy u obou kódů.
- NÁLEZ F (nízká): HANDOFF §9 uvádí `DIRECT_URL`, realita je `MIGRATION_DATABASE_URL`.
- NÁLEZ G (nízká): HANDOFF §9 vs `.env.example` — chybí `UPSTASH_*`, přebývá `AUTH_RESEND_KEY`/`EMAIL_FROM`/`IP_HASH_SALT`/`NEXT_PUBLIC_ROOT_DOMAIN`.
- NÁLEZ H (nízká): formát kanonické hlavičky dle HANDOFF §4 dodržuje jen HANDOFF.md; ostatní docs mají `# CANONICAL / Version:`; BACKLOG.md hlavičku nemá.
- NÁLEZ I (nízká): `DECISIONS.md` má na 4 řádcích rozbité UTF-8 (mojibake), jediný takový dokument.
- NÁLEZ J (nízká): `NotificationLog.scheduledFor` je naivní `DateTime` (ne `@db.Timestamptz`) — dnes NEROZBITÉ (dispatcher váže JS Date, ne SQL `now()`), ale latentní past.
- POZN.: `$queryRaw` v `resolve.test.ts:517` NENÍ porušení §5.1/2 — DECISIONS.md ho výslovně autorizuje jako defense-in-depth RLS test. Formulace zákazu by měla říkat "produkční kód", ne "adresář".
