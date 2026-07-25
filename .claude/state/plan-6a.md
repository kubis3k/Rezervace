# PLÁN FÁZE 6a

<!-- PLAN · PHASE-6a · 2026-07-25 · vstup: docs/PHASE-6A.md v1.0, docs/HANDOFF.md v1.0 -->

Zjištěný stav, na kterém plán stojí: `src/middleware.ts` (ne root) už `app.<root>` řeší jako
bez-tenanta a **maže podvržené `x-tenant-*` hlavičky** → §2.2 je hotové. `Membership` je
tenant-scoped v extensionu i v RLS (`current_setting('app.tenant_id')`). `Session/Account/User/
VerificationToken` RLS nemají. Vitest je `environment: "node"` bez jsdom/RTL → **žádné
komponentové testy**, UI se testuje Playwrightem (`@axe-core/playwright` je k dispozici).
`rescheduleBooking(publicToken, barberId, startsAt)` — bere token, ne ID. NO_SHOW **není** v
partial WHERE EXCLUDE constraintu → změna na NO_SHOW uvolňuje slot a MUSÍ invalidovat cache.

## 1. INKREMENTY

### I1 — `feat(auth): membership schema, RLS self-read policy a seed uživatelů`
- Cíl: datový základ pro session bez porušení dvouvrstvé izolace.
- Soubory: `prisma/schema.prisma` (`Membership.lastActiveAt DateTime?`), nová migrace
  `add_membership_last_active` (+ `CREATE POLICY membership_self_read ON "Membership" FOR SELECT
  USING ("userId" = current_setting('app.user_id', true))`), `prisma/seed.ts` (OWNER, MANAGER,
  2× BARBER s `barberId`, 1 BARBER **bez** `barberId`, 1 uživatel v obou tenantech).
- Testy: `tests/adminSession.test.ts` — pod `app.user_id` vidím jen svá členství, cizí 0 řádků,
  bez `app.user_id` 0 řádků; seed vytvoří 6 členství ve 2 tenantech.
- Bez toho: `resolveActiveTenant`/TenantSwitcher nemá odkud vzít seznam tenantů (viz konflikt K6).

### I2 — `feat(auth): Auth.js v5 s magic linkem přes NotificationService`
- Cíl: přihlášení. Instaluj `next-auth@beta`, `@auth/prisma-adapter`.
- Soubory: `src/auth.ts` (PrismaAdapter nad `systemPrisma`, `session: { strategy: "database" }`,
  vlastní `sendVerificationRequest`, `maxAge` tokenu 900 s), `src/app/(auth)/prihlaseni/page.tsx`,
  `src/app/(auth)/overeni/page.tsx`, `src/app/api/auth/[...nextauth]/route.ts`,
  `src/lib/notifications/types.ts` + `templates/index.tsx` (+ `auth_magic_link`),
  `src/server/auth/magicLink.ts` (synchronní `NotificationService.dispatch`, **bez** NotificationLog
  řádku — viz K5), `.env.example` (+ `NEXT_PUBLIC_ROOT_DOMAIN`, `PUBLIC_APP_URL`).
- Testy: `tests/authMagicLink.test.ts` — sender volá `NotificationService.dispatch` (spy) s
  `template: "auth_magic_link"`, `fromName` bez jména tenanta, odkaz na `PUBLIC_APP_URL`, HTML+text
  neprázdné, žádný `NotificationLog` řádek nevznikl; `src/auth.ts` neexportuje jwt strategii.
- Bez toho: nelze se přihlásit, všechny další inkrementy netestovatelné end-to-end.

### I3 — `feat(auth): session, requireRole, appointmentScope`
- Cíl: **bezpečnostní jádro před jakýmkoliv UI.**
- Soubory: `src/server/auth/errors.ts` (`ForbiddenError`), `src/server/auth/session.ts`
  (`getAdminSession()` = `auth()` + members přes `app.user_id`, cookie `active_tenant`, obalené
  React `cache()`; `resolveActiveMembership()` — **ne** `resolveActiveTenant`, jméno je obsazené),
  `src/server/auth/requireRole.ts`, `src/server/auth/scope.ts` (`appointmentScope` +
  `requireAppointment(id)` který na `null` hodí `ForbiddenError`).
- Testy: `tests/adminScope.test.ts` — 3 role × `appointmentScope`; BARBER bez `barberId` →
  `ForbiddenError`; `requireAppointment` s cizím ID → `ForbiddenError` (ne `null`, ne `[]`);
  cookie s tenantem, kde uživatel není členem → `ForbiddenError`; `?tenantId=` v argumentech
  akce nemá efekt.
- Bez toho: každý pozdější loader si scope napíše ručně → barber vidí kolegy (§9/2).

### I4 — `feat(booking): ADMIN výjimky v createBooking podle §7.3`
- Cíl: jediná autorizovaná změna v booking core. Samostatný commit kvůli reviewovatelnosti.
- Soubory: `src/server/booking/createBooking.ts` (nový `options.staffUserId?: string`; **jen** když
  je zároveň `source === "ADMIN"` **a** `staffUserId` je z serverové session, přeskoč IP limit,
  telefonní limit, `LEAD_TIME_VIOLATION`, `HORIZON_VIOLATION`, `CONSENT_REQUIRED`; do `AuditLog.diff`
  přidej `{ channel: "PHONE", createdByUserId }`), `docs/DECISIONS.md` (+ GDPR odůvodnění).
- Testy: `tests/createBookingAdmin.test.ts` — STAFF za 20 min projde; STAFF na obsazený slot
  `SLOT_TAKEN`/`SLOT_INVALID`; `CLIENT_BLOCKED` a idempotence platí i pro STAFF; **request se
  `source: "ADMIN"` bez `staffUserId` dostane plné limity** (spoof); audit řádek obsahuje
  `createdByUserId`.
- Bez toho: quick add „za 20 minut" (§5.6) selže na lead time.

### I5 — `feat(admin): server actions nad rezervacemi a alerty`
- Cíl: veškerá mutace adminu, bez UI. Všechno v `runWithTenantContext` + `withTenantTransaction`.
- Soubory: `src/server/admin/appointments.ts` (`listDayAppointments`, `setAppointmentStatus`
  (přes `canTransition(from,to,"STAFF")`), `quickAddAppointment` (→ `createBooking`),
  `moveAppointment` (načti scopovaně `publicToken` → `rescheduleBooking(token, …)`),
  `cancelAppointment` (→ `cancelBooking({ appointmentId })`)),
  `src/server/admin/alerts.ts` (AuditLog `notification.critical_failure` → `diff.appointmentId` →
  klient jméno + `phoneE164`; `appointment.no_show_suggested`; ack přes AuditLog
  `notification.critical_failure_ack`).
- Testy: `tests/adminAppointments.test.ts` — matice **3 role × 5 akcí = 15**; BARBER s cizím ID →
  `Forbidden` u všech pěti; BARBER bez `barberId` → `Forbidden`; uživatel ve 2 tenantech nikdy
  nedostane data druhého; odebrání `Membership` → další akce `Forbidden`.
  `tests/adminMove.test.ts` — `moveAppointment` volá `rescheduleBooking` (spy, ne
  `appointment.update`), po přesunu nový `publicToken ≠ starý`, `NotificationLog`
  `booking_rescheduled`, `AuditLog` s `toAppointmentId`, invalidační tagy pro **oba** barbery
  (`setTagInvalidatorForTests`); přesun o 15 min uspěje; na obsazený slot → původní zůstane
  `CONFIRMED`; `setAppointmentStatus` na NO_SHOW invaliduje availability tag.
  `tests/adminAlerts.test.ts` — kritický alert nese `phoneE164`; ack ho skryje.
- Bez toho: UI by si napsalo vlastní update path (§9/1) — nejdražší chyba fáze.

### I6 — `feat(admin): shell, tenant switcher, alert banner`
- Cíl: layout, na kterém visí obě obrazovky. Light theme.
- Soubory: `src/app/(admin)/layout.tsx` (odmítni request s `x-tenant-slug` → 404;
  `<div class="admin-light">` a tokeny v `globals.css`), `src/app/(admin)/app/page.tsx` (redirect
  BARBER → `/app/dnes`, jinak `/app/kalendar`), `src/components/admin/TenantSwitcher.tsx`
  (jen >1 členství, server action nastaví cookie + `lastActiveAt`),
  `src/components/admin/AlertBanner.tsx` (`tel:` link + text „zavolejte klientovi a předejte nový
  odkaz"), `StatusBadge.tsx`, nav se zašedlými položkami 6b.
- Testy: `tests/e2e/admin-shell.spec.ts` — switcher chybí u 1 členství, mění data u 2; admin na
  `pepa.localhost` je 404; `axe` 0 serious/critical; banner obsahuje `a[href^="tel:"]`.
- Bez toho: obrazovky nemají kam vykreslit alert ani přepínač tenanta.

### I7 — `feat(admin): kalendář, side panel, drag & drop`
- Cíl: desktopová obrazovka. Instaluj `@dnd-kit/core|utilities|modifiers`.
- Soubory: `src/server/admin/calendarDay.ts` (rozsah dne z `resolveCachedWorkWindows`, nikdy
  00:00–24:00; vrací **předpočítané minuty od začátku mřížky + hotové stringy z `format.ts`**),
  `src/components/admin/{CalendarGrid,BarberColumn,AppointmentBlock,AppointmentPanel,QuickAddDialog}.tsx`,
  `src/app/(admin)/app/kalendar/page.tsx` (`export const dynamic = "force-dynamic"`).
- Testy: `tests/adminCalendarDay.test.ts` — mřížka 15 min, rozsah = pracovní okna, časy odpovídají
  zóně tenanta (běží i v `test:tz`); nepovolený přechod není v `actions[]` (`ARRIVED` nemá
  `COMPLETED` u CLIENT, `COMPLETED` nemá nic).
  `tests/e2e/admin-calendar.spec.ts` — drop → blok se hne, na chybě se **vrátí** a zobrazí
  „Někdo mezitím obsadil…"; potvrzovací dialog obsahuje „původní odkaz … přestane platit";
  polling se během dragu nepřekresluje; `axe` 0 serious/critical; screenshoty do
  `docs/screens/admin/`.
- Bez toho: hlavní obrazovka fáze chybí.

### I8 — `feat(admin): obrazovka Dnes`
- Cíl: mobilní seznam. Soubory: `src/app/(admin)/app/dnes/page.tsx`,
  `src/components/admin/{TodayList,TodayCard}.tsx`.
- Testy: `tests/e2e/admin-dnes.spec.ts` @390×844 — jeden tap mění status, tap targety ≥44×44,
  `tel:` a `mapsUrl` jsou přímé odkazy, proběhlé zašedlé, `axe` 0 serious/critical, screenshot.
  `tests/adminToday.test.ts` — BARBER dostane jen své, OWNER přepínačem cizí, časy v zóně tenanta.
- Bez toho: barber v provozu nemá použitelnou obrazovku (HANDOFF §5.8/59).

### I9 — `feat(cron): mark-no-shows jako návrhy ke schválení`
- Cíl: dokončit odložené z Fáze 5. Soubory: `src/app/api/cron/mark-no-shows/route.ts`
  (`isAuthorizedCronRequest`, loop přes tenanty jako `purge-notifications`, `AuditLog`
  `appointment.no_show_suggested`, komentář „tento job needitujue dostupnost → neinvaliduje cache"),
  `vercel.json` (hodinový schedule), `docs/DECISIONS.md`, checkpoint report.
- Testy: `tests/markNoShows.test.ts` — status zůstává `CONFIRMED`; `endsAt + 2 h > now` návrh
  nevytvoří; dvojí běh vytvoří jeden návrh; návrh zmizí, jakmile status opustí `CONFIRMED`.
- Bez toho: no-show se nikdy nezapíše (a §9/5 zakazuje automatiku).

## 2. RISK REGISTER (§9)

1. **Vlastní update path** — `moveAppointment` má `appointmentId`, `rescheduleBooking` chce
   `publicToken` → pokušení napsat `appointment.update({startsAt})`. Guard: spy
   `vi.spyOn(reschedule, "rescheduleBooking")` v `tests/adminMove.test.ts` + assert, že
   `publicToken` po přesunu je nový a `NotificationLog.template = booking_rescheduled` existuje.
2. **Scoping jen v UI** — loader kalendáře si napíše `where: { barberId: selected }` z URL.
   Guard: `tests/adminAppointments.test.ts` volá akce **přímo** s cizím ID; grep-test v
   `tests/adminScope.test.ts`, že `src/server/admin/*.ts` neobsahuje `barberId:` mimo
   `appointmentScope`.
3. **Prázdný seznam místo Forbidden** — `findFirst` se scope where vrátí `null`. Guard:
   `requireAppointment()` je jediná cesta; test `expect(...).rejects.toThrow(ForbiddenError)`.
4. **Undo terminálních stavů** — side panel generuje akce z výčtu statusů. Guard: akce se generují
   z `canTransition`; test „`COMPLETED` → `actions.length === 0`".
5. **Automatický no-show** — cron by mohl `update({status:"NO_SHOW"})`. Guard: test čte status po
   běhu cronu a očekává `CONFIRMED`.
6. **Tenant z requestu** — `moveAppointment(tenantId, id)` v signatuře. Guard: server actions
   nepřijímají `tenantId` (typový test) + test s podvrženým argumentem.
7. **JWT sessions** — default Auth.js při chybějícím adapteru. Guard: test importuje config a
   asserted `session.strategy === "database"`; test „smazané Membership → okamžitě Forbidden".
8. **Vlastní SMTP** — `EmailProvider({ server })`. Guard: spy na `NotificationService.dispatch` a
   assert, že `nodemailer` není v `package.json`.
9. **Websockety/SSE** — Guard: grep test na `EventSource|new WebSocket|socket.io` v `src/**`.
10. **Ruční `revalidateTag`** — status na NO_SHOW uvolní slot; autor to „pojistí" ručně. Guard:
    grep test na `revalidateTag` mimo `src/server/cache/**`; test, že tag vznikne sám. **Druhá past:
    zápis mimo `withTenantTransaction` invalidaci tiše zahodí** — proto assert na tagy.
11. **`toLocaleString` bez zóny** — ESLint hlídá `toLocale*`, ale **ne** `new Intl.DateTimeFormat`
    bez `timeZone`. Guard: rozšiř `eslint.config.mjs` selectorem na `Intl.DateTimeFormat` mimo
    `src/lib/format.ts` + `test:tz` pokrývá `tests/adminCalendarDay.test.ts`.
12. **Dark theme** — root layout je společný s dark veřejnou částí. Guard: `.admin-light` scope,
    e2e assert `getComputedStyle(body).backgroundColor` je světlá.
13. **Blok zůstane po chybě** — optimistický stav se nevrátí, protože server action hodí. Guard:
    e2e test se seedovanou kolizí kontroluje pozici bloku po chybě.
14. **Změna ceny při resize** — viz konflikt K3; guard: test `priceCzk` před/po je shodná.
15. **Jiná změna v booking core** — resize a lead time nutí sáhnout do jádra. Guard: `git diff
    --stat src/server/booking/` v checkpointu smí ukazovat **jen** `createBooking.ts`.
16. **Obrazovky 6b / waitlist** — Guard: nav položky jsou `<span aria-disabled>`; e2e assert, že
    `/app/klienti` je 404.

## 3. OTEVŘENÁ ROZHODNUTÍ (doporučení)

- **`app.example.cz` vs. subdomény:** (a) nechat middleware jak je — už `app.` mapuje na
  bez-tenanta a maže podvržené hlavičky; (b) přidat matcher navíc. → **(a)** + admin layout
  aktivně odmítne request, který `x-tenant-slug` nese.
- **Shape session:** (a) role/barberId v Auth.js `session` callbacku; (b) `AdminSession` skládaná
  v `getAdminSession()` a memoizovaná React `cache()` per request. → **(b)**: (a) by drželo roli
  v DB session a přepnutí tenanta ani odebrání členství by se neprojevilo (§9/7).
- **Polling vs. cache extension:** (a) `unstable_cache` i pro admin čtení; (b) admin čtení
  necachovat (`force-dynamic`), invalidace zůstane jen pro veřejnou availability. → **(b)**:
  30s poll nad 30s TTL dává až 60s zpoždění a cache key by musel nést roli+barberId (jinak
  poisoning napříč rolemi).
- **Telefon do kritického alertu:** (a) doplnit `markCriticalFailure.ts` o telefon; (b) dohledat
  ho v `alerts.ts` z `diff.appointmentId` → `Appointment.client`. → **(b)**: PII do `AuditLog`
  je proti minimalizaci a `markCriticalFailure` běží i pro už smazané kontexty.
- **Stav „nevyřízeno":** ack řádkem `AuditLog notification.critical_failure_ack` (bez modelu);
  no-show návrh je pending, dokud je status `CONFIRMED`.
- **E2E auth:** Playwright si vloží `Session` řádek přímo do DB a nastaví cookie (magic link
  přes e-mail se v e2e nedá odposlechnout).

## 4. KONFLIKTY SPECIFIKACE (nespravovat tiše)

- **K1 (kalibrační, vysoká):** §7.1 „odklikne na `NO_SHOW` nebo `COMPLETED`" — `transitions.ts`
  nemá `CONFIRMED:COMPLETED:STAFF`. Bez dvoukroku `ARRIVED→COMPLETED` to nejde a §9/15 zakazuje
  úpravu jádra. Návrh: v UI nabídnout `NO_SHOW` a `Přišel → Hotovo`, nebo doplnit trojici (mimo 6a).
- **K2 (vysoká):** `rescheduleBooking` má první parametr `publicToken`, ne `appointmentId` (§5.3
  mlčky předpokládá ID). Admin musí token přečíst — a to je čtení tokenu pod scopem BARBERa;
  nescopovaný lookup = IDOR na cizí rezervaci.
- **K3 (vysoká):** §5.5 resize **nemá cestu**: `rescheduleBooking` počítá `durationMinutes` z
  `ServiceBarber/Service` a požadovanou délku ignoruje; změna délky by znamenala novou funkci v
  booking core (§9/15) nebo vlastní update (§9/1). Navíc `priceCzk` se při přesunu **přepočítá z
  aktuálního katalogu**, takže i drag&drop může tiše změnit cenu — proti duchu §5.5 („cena je
  snapshot"). Doporučení: resize v 6a vypustit a nahlásit, cenu řešit v 6b.
- **K4 (vysoká):** `rescheduleBooking` vynucuje `LEAD_TIME_VIOLATION`/`HORIZON_VIOLATION` pro
  všechny aktéry, kdežto §7.3 dává personálu výjimku jen v `createBooking` → drag&drop na termín
  za 20 minut selže. Oprava = změna jádra, tedy mimo autorizaci.
- **K5 (střední-vysoká):** magic link přes `NotificationService` naráží na tři věci:
  `NotificationLog.tenantId` je povinný (login je bez tenanta), dispatcher by `auth_magic_link`
  zahodil jako `APPOINTMENT_CANCELLED` (není ve výjimkovém seznamu) a `TemplateContext.tenant` je
  povinný. Řeším synchronním `dispatch` bez fronty + syntetickým kontextem — ale §2.1 to neříká.
- **K6 (vysoká):** §2.3 vyžaduje seznam členství uživatele, ale `Membership` má RLS
  `tenantId = current_setting('app.tenant_id')` a extension `requireTenantContext()` → cross-tenant
  čtení vrátí **0 řádků**. Bez nové RLS policy (mimo §2.4) zbývá jen smyčka přes všechny tenanty.
  **Potřebuji souhlas s migrací nad rámec §2.4** (I1).
- **K7 (střední):** §5.2 chce „počet návštěv, počet no-show", ale `Client.visitCount` /
  `noShowCount` **nikdo nikdy nezapisuje** — jsou trvale 0. Doporučení: počítat `groupBy` ze
  `Appointment` (COMPLETED / NO_SHOW), čítače nezavádět, aby nevznikly dva zdroje pravdy.
- **K8 (střední):** `AuditLog` nemá stav „vyřízeno", ale §4 mluví o „nevyřízeném alertu" a §7.1
  zakazuje nový model → dismiss je reprezentovatelný jen konvencí (ack řádek).
- **K9 (nízká):** §1 chce `resolveActiveTenant(session)` v `src/server/auth/session.ts`, ale
  `src/server/tenancy/resolve.ts` už exportuje `resolveActiveTenant(lookup)` s jinou semantikou →
  přejmenovat na `resolveActiveMembership`.
- **K10 (nízká):** zadání odkazuje na root `middleware.ts`; reálně je `src/middleware.ts`.
  Prerequisites §0 také tvrdí 139/139 a hotový dispatcher — platí, ale flow-state má nálezy A–J
  (SPEC má starou definici `gridOrigin`, `test:tz` běží jen na `compute.test.ts`, `PUBLIC_APP_URL`
  má tichý fallback na localhost), které 6a nezavírá a v checkpointu je zopakuj.
