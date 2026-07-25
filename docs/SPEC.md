# ZADÁNÍ PRO CODING AGENTA — Multi-tenant rezervační SaaS pro barbershopy

<!-- CANONICAL · SPEC v2.0 · 2026-07-25 -->

> **Jak s tímto dokumentem pracovat:** Toto je specifikace, ne přání. Postupuj po fázích (§19), po každé fázi zastav a nech si potvrdit checkpoint. Nikdy nepřidávej funkce, které nejsou ve scope (§2). Když je něco ve specifikaci nejednoznačné, **zeptej se místo hádání** — a v otázce nabídni konkrétní varianty.
>
> **Jazyk:** kód, identifikátory, komentáře, commit messages = **anglicky**. Veškerý UI text viditelný pro uživatele = **česky**. Připrav i18n strukturu (`cs` jako default), ale překlady nedělej.

---

## 1. PRODUKTOVÝ KONTEXT

Stavíme **multi-tenant SaaS rezervační systém specializovaný na barbershopy** pro český trh. Ne obecný "booking systém pro služby" — každé produktové rozhodnutí se řeší optikou barbershopu:

- Klient je loajální **konkrétnímu barberovi**, ne salonu → barber je v UI na prvním místě.
- Rezervace probíhá **z mobilu, večer, bez chuti se registrovat** → identita = telefonní číslo, žádný účet.
- Průměrná služba je 30–60 min, cena 300–700 Kč → **rychlost rezervace je hlavní metrika** (cíl: pod 30 sekund od otevření odkazu po potvrzení).
- Každý barber má vlastní pracovní dobu, vlastní ceník a vlastní podmnožinu služeb.
- No-show je hlavní ekonomický problém, který systém řeší (viz §11 a §10).

Konkurence, kterou překonáváme (nekopíruj, ale znej): Reservio, Bookio, Noona, MyFox, Salona, barbiere.cz (CZ); Booksy, Fresha, Squire, theCut (zahraničí).

**Diferenciace v1:** rychlost rezervačního flow + kvalita waitlistu + vlastní branding tenanta na vlastní subdoméně. Nic jiného.

---

## 2. SCOPE v1 — CO ANO A CO NE

### v1 obsahuje

- Multi-tenant architekturu (tenant = jeden barbershop) s izolací dat
- Veřejné rezervační flow bez registrace klienta
- Generátor dostupných slotů s tříúrovňovou pracovní dobou
- Transakční vytvoření rezervace s garancí proti kolizi na úrovni DB
- Zrušení a přesun rezervace klientem přes signed token (bez loginu)
- **Waitlist** na obsazené termíny + automatické nabízení uvolněných slotů
- Admin: kalendář, denní seznam, klienti, služby, tým, pracovní doba, nastavení, základní statistiky
- Auth pro personál (Auth.js v5), role OWNER / MANAGER / BARBER
- E-mailové notifikace (potvrzení, připomínka, zrušení, nabídka z waitlistu)
- Audit log a základní GDPR nástroje (export, výmaz klienta)

### v1 NEOBSAHUJE — neimplementuj, ale připrav rozhraní

| Feature | Stav ve v1 | Co udělat |
|---|---|---|
| **SMS notifikace** | ⏭ v2 | Ve v1 jen `NotificationChannel` interface + `EmailChannel` + stub `SmsChannel`. **Plná specifikace v §21.1** — implementuj až ve Fázi 9. |
| **Pokročilé připomínky** (konfigurovatelná kadence, potvrzení klientem, eskalace) | ⏭ v2 | Ve v1 fixní e-mailové T−24 h / T−2 h. **Plná specifikace v §21.2.** |
| **Sync s externím kalendářem** (Google / ICS) | ⏭ v2 | Ve v1 vůbec nic, ani stub. **Plná specifikace v §21.3** — schéma se rozšiřuje, proto to čti dřív, než začneš Fázi 2. |
| Zálohy / platby kartou | ❌ | `Appointment.status` obsahuje `PENDING_DEPOSIT`, `Service.depositCzk` (nullable) existuje ve schématu. Žádná platební logika. |
| Walk-in / frontový režim | ❌ | `Appointment.source` obsahuje `WALK_IN`. Nic víc. |
| Fakturace tenantům (subscriptions) | ❌ | `Tenant.plan` a `Tenant.status` existují, fakturace je zatím manuální mimo systém. |
| Marketplace / veřejný katalog salonů | ❌ | Nic. Neplánuj to. |
| Mobilní native app | ❌ | Responzivní web, PWA manifest ano, native ne. |
| Věrnostní program, produkty, POS | ❌ | Nic. |

**Pokud tě něco svádí přidat nad tento seznam, nepřidávej to a napiš to do `docs/BACKLOG.md`.**

---

## 3. STACK

```
Next.js 15 (App Router, Server Components, Server Actions)
TypeScript — strict: true, noUncheckedIndexedAccess: true
PostgreSQL 16 (Neon nebo Vercel Postgres)
Prisma 6 (+ Prisma Client Extensions pro tenant scoping)
Auth.js v5 (next-auth beta) + Prisma adapter
Tailwind CSS v4 (@theme) + shadcn/ui
Zod — validace všech vstupů na hranici serveru
Resend — transakční e-maily
React Email — šablony e-mailů
Luxon NEBO date-fns-tz — práce s časovými zónami (vyber jedno, nemíchej)
Vitest — unit testy (engine, čistá logika)
Playwright — 3 E2E scénáře (§17)
Deploy: Vercel
```

**Zakázané:** vlastní implementace timezone matematiky, `moment.js`, ORM query buildery mimo Prisma, client-side výpočet dostupnosti nebo ceny.

---

## 4. MULTI-TENANCY

**Model:** shared database, shared schema, `tenantId` na každé business tabulce. Jeden Postgres, jedno schéma.

### Rozpoznání tenanta

```
pepa.example.cz          → slug "pepa"
barbershop-brno.cz       → Tenant.customDomain
app.example.cz           → admin (tenant z session/membershipu)
```

1. `middleware.ts` parsuje `Host` header → vytáhne slug nebo custom domain.
2. Uloží do request headeru `x-tenant-slug`.
3. Server layout resolvuje `Tenant` a vloží do `AsyncLocalStorage` kontextu.
4. Neexistující tenant nebo `status = SUSPENDED` → 404 (nikdy neprozrazuj, že tenant existuje, ale je pozastavený).

### Izolace dat — DVĚ nezávislé vrstvy, obě povinné

**Vrstva 1 — Prisma Client Extension.** Extension čte `tenantId` z `AsyncLocalStorage` a automaticky:
- injektuje `where: { tenantId }` do všech `find*`, `update*`, `delete*`, `count`, `aggregate`
- injektuje `data.tenantId` do všech `create*`
- **hodí výjimku**, pokud je operace nad tenant-scoped modelem provedena bez tenant kontextu

Modely mimo scoping (globální): `User`, `Account`, `Session`, `VerificationToken`, `Tenant`.

**Vrstva 2 — Postgres RLS.** Zapni RLS na všech tenant-scoped tabulkách s policy proti `current_setting('app.tenant_id')`. Aplikace nastavuje `SET LOCAL app.tenant_id` na začátku každé transakce. Aplikace se připojuje pod rolí, která **není** owner tabulek a nemá `BYPASSRLS`. Migrace běží pod owner rolí.

> Extension chrání proti chybě programátora, RLS chrání proti chybě v extensionu. Nevynechávej ani jedno. Pokud RLS způsobí problém, který neumíš vyřešit, zastav a zeptej se — neobcházej to.

### Testy izolace (povinné, §17)
Každý test, který ověřuje čtení dat, musí mít variantu "tenant B nevidí data tenanta A".

---

## 5. DATOVÝ MODEL

Prisma schéma níže je závazné. Jména polí neměň. Můžeš přidat indexy.

```prisma
// ---------- TENANT & IDENTITY ----------

model Tenant {
  id            String   @id @default(cuid())
  slug          String   @unique
  customDomain  String?  @unique
  name          String
  timezone      String   @default("Europe/Prague") // IANA
  currency      String   @default("CZK")
  status        TenantStatus @default(TRIAL)
  plan          String   @default("free")

  // branding
  logoUrl       String?
  accentColor   String?  // hex, override design tokenu
  heroImageUrl  String?
  address       String?
  phone         String?
  email         String?
  instagramUrl  String?
  mapsUrl       String?

  // booking policy
  slotGranularityMinutes Int @default(15)
  minLeadTimeMinutes     Int @default(60)
  maxAdvanceDays         Int @default(60)
  cancelDeadlineHours    Int @default(4)
  rescheduleDeadlineHours Int @default(4)
  allowClientCancel      Boolean @default(true)
  allowClientReschedule  Boolean @default(true)
  cancellationPolicyText String? // zobrazí se ve wizardu i v e-mailu

  // waitlist
  waitlistEnabled        Boolean @default(true)
  waitlistOfferTtlMinutes Int    @default(30)
  waitlistMode           WaitlistMode @default(SEQUENTIAL)

  memberships   Membership[]
  barbers       Barber[]
  services      Service[]
  clients       Client[]
  appointments  Appointment[]
  workingHours  WorkingHours[]
  exceptions    ScheduleException[]
  waitlist      WaitlistEntry[]
  notifications NotificationLog[]
  auditLogs     AuditLog[]

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}

enum TenantStatus { TRIAL ACTIVE SUSPENDED }
enum WaitlistMode { SEQUENTIAL BROADCAST }

model User {          // personál, globální identita
  id            String   @id @default(cuid())
  email         String   @unique
  name          String?
  emailVerified DateTime?
  image         String?
  memberships   Membership[]
  accounts      Account[]
  sessions      Session[]
  createdAt     DateTime @default(now())
}

model Membership {
  id       String @id @default(cuid())
  tenantId String
  userId   String
  role     Role
  barberId String? @unique   // pokud je člen zároveň barber

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)
  barber Barber? @relation(fields: [barberId], references: [id])

  @@unique([tenantId, userId])
  @@index([userId])
}

enum Role { OWNER MANAGER BARBER }

// Auth.js modely (Account, Session, VerificationToken) — standardní, dogeneruj podle Prisma adapteru.

// ---------- KATALOG ----------

model Barber {
  id          String  @id @default(cuid())
  tenantId    String
  displayName String
  slug        String              // pro URL /rezervace?barber=marek
  bio         String?
  photoUrl    String?
  colorHex    String?             // barva v admin kalendáři
  isActive    Boolean @default(true)
  sortOrder   Int     @default(0)

  tenant       Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  services     ServiceBarber[]
  workingHours WorkingHours[]
  exceptions   ScheduleException[]
  appointments Appointment[]
  waitlist     WaitlistEntry[]
  membership   Membership?

  @@unique([tenantId, slug])
  @@index([tenantId, isActive])
}

model Service {
  id              String  @id @default(cuid())
  tenantId        String
  name            String
  description     String?
  durationMinutes Int
  bufferMinutes   Int     @default(0)   // úklid/dezinfekce po službě
  priceCzk        Int                   // v celých Kč, NIKDY float
  depositCzk      Int?                  // v1 nepoužito, jen schéma
  isActive        Boolean @default(true)
  sortOrder       Int     @default(0)

  tenant       Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  barbers      ServiceBarber[]
  appointments Appointment[]
  waitlist     WaitlistEntry[]

  @@index([tenantId, isActive])
}

model ServiceBarber {          // M:N + per-barber override
  id              String @id @default(cuid())
  tenantId        String
  serviceId       String
  barberId        String
  durationMinutes Int?         // null = zdědí ze Service
  priceCzk        Int?         // null = zdědí ze Service

  service Service @relation(fields: [serviceId], references: [id], onDelete: Cascade)
  barber  Barber  @relation(fields: [barberId], references: [id], onDelete: Cascade)

  @@unique([serviceId, barberId])
  @@index([tenantId])
}

// ---------- DOSTUPNOST ----------

// barberId = null → výchozí pracovní doba salonu
// Časy jsou v MINUTÁCH OD MIDNIGHT V LOKÁLNÍM ČASE TENANTA.
// Nikdy neukládej opakující se pravidla jako timestamp — rozbije se to na DST.
model WorkingHours {
  id          String @id @default(cuid())
  tenantId    String
  barberId    String?
  weekday     Int    // 1 = Mon ... 7 = Sun (ISO)
  startMinute Int    // 540 = 09:00
  endMinute   Int    // 1080 = 18:00

  tenant Tenant  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  barber Barber? @relation(fields: [barberId], references: [id], onDelete: Cascade)

  @@index([tenantId, barberId, weekday])
}

// Jednorázová výjimka. barberId = null → celý salon (svátek, dovolená provozovny).
model ScheduleException {
  id          String   @id @default(cuid())
  tenantId    String
  barberId    String?
  date        DateTime @db.Date        // lokální datum tenanta
  kind        ExceptionKind
  startMinute Int?                     // povinné pro CUSTOM_HOURS
  endMinute   Int?
  note        String?

  tenant Tenant  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  barber Barber? @relation(fields: [barberId], references: [id], onDelete: Cascade)

  @@index([tenantId, date])
}

enum ExceptionKind { CLOSED CUSTOM_HOURS }

// ---------- KLIENTI & REZERVACE ----------

model Client {
  id             String  @id @default(cuid())
  tenantId       String
  phoneE164      String              // +420...
  name           String
  email          String?
  note           String?             // interní poznámka personálu
  isBlocked      Boolean @default(false)
  marketingConsentAt DateTime?
  createdAt      DateTime @default(now())

  // POZOR: visitCount / noShowCount / lastVisitAt zde ZÁMĚRNĚ NEJSOU.
  // Odvozené statistiky klienta se počítají z Appointment přes groupBy
  // v src/server/clients/stats.ts. Denormalizovaný čítač, který nikdo
  // nespravuje, driftuje; nepoužívaný čítač je pozvánka, aby do něj
  // někdo začal zapisovat a vznikly dva zdroje pravdy. Jediný zdroj
  // pravdy má být strukturální, ne dodržovaný konvencí.

  tenant       Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  appointments Appointment[]
  waitlist     WaitlistEntry[]

  @@unique([tenantId, phoneE164])
  @@index([tenantId, name])
}

model Appointment {
  id        String   @id @default(cuid())
  tenantId  String
  barberId  String
  serviceId String
  clientId  String

  startsAt      DateTime @db.Timestamptz(3)
  endsAt        DateTime @db.Timestamptz(3)  // start + duration (bez bufferu)
  blockedUntil  DateTime @db.Timestamptz(3)  // endsAt + bufferMinutes → používá EXCLUDE constraint

  status  AppointmentStatus @default(CONFIRMED)
  source  AppointmentSource @default(WEB)

  // snapshot v době rezervace — ceník se mění, historie se nesmí
  serviceNameSnapshot String
  durationMinutes     Int
  priceCzk            Int

  clientNote   String?
  internalNote String?

  publicToken String @unique @default(cuid())  // pro /r/[token]

  cancelledAt  DateTime?
  cancelReason String?
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  tenant  Tenant  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  barber  Barber  @relation(fields: [barberId], references: [id])
  service Service @relation(fields: [serviceId], references: [id])
  client  Client  @relation(fields: [clientId], references: [id])
  notifications NotificationLog[]

  @@index([tenantId, startsAt])
  @@index([tenantId, barberId, startsAt])
  @@index([tenantId, status, startsAt])
  @@index([tenantId, clientId, status])   // odvozené statistiky klienta (groupBy)
}

enum AppointmentStatus {
  PENDING_DEPOSIT   // v1 nepoužito
  CONFIRMED
  ARRIVED
  COMPLETED
  CANCELLED_BY_CLIENT
  CANCELLED_BY_SALON
  NO_SHOW
}

enum AppointmentSource { WEB ADMIN WAITLIST WALK_IN }

// ---------- WAITLIST ----------

model WaitlistEntry {
  id        String @id @default(cuid())
  tenantId  String
  clientId  String
  serviceId String
  barberId  String?          // null = jakýkoli barber

  dateFrom  DateTime @db.Date
  dateTo    DateTime @db.Date
  partOfDay PartOfDay @default(ANY)

  status         WaitlistStatus @default(ACTIVE)
  offerToken     String?  @unique
  offerExpiresAt DateTime?
  offeredSlotStartsAt DateTime? @db.Timestamptz(3)
  offerCount     Int      @default(0)
  createdAt      DateTime @default(now())

  tenant  Tenant  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client  Client  @relation(fields: [clientId], references: [id], onDelete: Cascade)
  service Service @relation(fields: [serviceId], references: [id])
  barber  Barber? @relation(fields: [barberId], references: [id])

  @@index([tenantId, status, dateFrom, dateTo])
}

enum WaitlistStatus { ACTIVE OFFERED CONVERTED EXPIRED CANCELLED }
enum PartOfDay { MORNING AFTERNOON EVENING ANY }

// ---------- INFRA ----------

model NotificationLog {
  id            String @id @default(cuid())
  tenantId      String
  appointmentId String?
  channel       NotificationChannelType
  template      String        // "booking_confirmed", "reminder_24h", ...
  recipient     String
  status        NotificationStatus @default(QUEUED)
  providerId    String?
  errorMessage  String?
  scheduledFor  DateTime?
  sentAt        DateTime?
  createdAt     DateTime @default(now())

  tenant      Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  appointment Appointment? @relation(fields: [appointmentId], references: [id], onDelete: SetNull)

  @@unique([appointmentId, template])   // idempotence: jedna připomínka jednou
  @@index([tenantId, status, scheduledFor])
}

enum NotificationChannelType { EMAIL SMS }
enum NotificationStatus { QUEUED SENT FAILED SKIPPED }

model AuditLog {
  id        String @id @default(cuid())
  tenantId  String
  actorType ActorType
  actorId   String?      // userId nebo clientId
  action    String       // "appointment.cancelled"
  entity    String
  entityId  String
  diff      Json?
  ipHash    String?
  createdAt DateTime @default(now())

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, entity, entityId])
  @@index([tenantId, createdAt])
}

enum ActorType { USER CLIENT SYSTEM }
```

---

## 6. RAW SQL MIGRACE (Prisma je neumí, napiš je ručně)

### 6.1 Zákaz kolize rezervací — **nejdůležitější řádek v celém projektu**

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Appointment"
  ADD CONSTRAINT appointment_no_overlap
  EXCLUDE USING gist (
    "barberId" WITH =,
    tstzrange("startsAt", "blockedUntil", '[)') WITH &&
  )
  WHERE (status IN ('CONFIRMED','ARRIVED','COMPLETED','PENDING_DEPOSIT'));
```

Aplikační kontrola dostupnosti je **UX** (uživatel dostane hezkou chybu). Tento constraint je **pravda**. Když ho DB odmítne (`23P01`), aplikace to musí odchytit a vrátit `SLOT_TAKEN` s návrhem 3 nejbližších alternativ. Nikdy tento constraint nemaž kvůli tomu, že "brání v testech".

### 6.2 RLS

Pro každou tenant-scoped tabulku:

```sql
ALTER TABLE "Appointment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Appointment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Appointment"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
```

### 6.3 Ostatní

- Case-insensitive unique index na `Client.phoneE164` není potřeba (E.164 je normalizované), ale **normalizaci vynuť v aplikaci** (`libphonenumber-js`, default region CZ).
- Partial index: `CREATE INDEX ON "Appointment" ("tenantId","startsAt") WHERE status = 'CONFIRMED';`

---

## 7. AVAILABILITY ENGINE

Nejdůležitější modul. Musí být **čistá funkce, plně unit-testovatelná bez DB**.

```
src/lib/availability/
  compute.ts      // čistá logika, žádné I/O
  resolve.ts      // načtení dat z DB + volání compute
  types.ts
  compute.test.ts
```

### 7.1 Čisté jádro

```ts
export type Interval = { start: Date; end: Date }; // UTC instanty

export type ComputeSlotsParams = {
  workIntervals: Interval[];   // už resolvované na UTC pro daný den
  busyIntervals: Interval[];   // existující rezervace včetně bufferů
  serviceDurationMinutes: number;
  serviceBufferMinutes: number;
  granularityMinutes: number;
  earliestStart: Date;         // now + minLeadTime
  latestStart: Date;           // konec horizontu
  gridOrigin: Date;            // UTC instant lokální půlnoci — referenční bod mřížky
  allowBufferOverflow?: boolean; // default false; ve v1 NENÍ tenant setting
};

export function computeSlots(p: ComputeSlotsParams): Interval[];
```

**Algoritmus:**

1. Slouč a setřiď `busyIntervals` (merge overlapping).
2. Pro každý `workInterval` odečti busy intervaly → seznam volných úseků.
3. V každém volném úseku iteruj kandidátní starty na gridu `granularityMinutes`, zarovnané na celou hodinu lokálního času (ne na "now").
4. Slot je platný, když `start + duration + buffer <= konec volného úseku`.
   - **Buffer se počítá do blokace, ale ne do zobrazené délky.** Když buffer nevejde na konec pracovní doby, slot NEEXISTUJE (barber nemá čas uklidit).
   - Výjimka: pokud je buffer poslední aktivitou dne, povol přesah bufferu za konec pracovní doby o max `bufferMinutes`. **Toto zapni configem `allowBufferOverflow`, default `false`.**
5. Zahoď slot, pokud `start < earliestStart` nebo `start > latestStart`.
6. Vrať setříděné, deduplikované.

### 7.2 Resolver (I/O vrstva)

```ts
getAvailability({
  tenantId, serviceId,
  barberIds,            // [] = všichni barbeři, kteří umí službu
  fromDate, toDate,     // lokální data tenanta
  now,
}): Promise<Record<string /*ISO date*/, Slot[]>>
```

Kroky:
1. Načti tenanta (timezone, policy) a `ServiceBarber` (per-barber duration/price override).
2. Pro každý den v rozsahu a každého barbera resolvuj pracovní dobu **v tomto pořadí priority**:
   1. `ScheduleException` pro barbera pro daný den (`CLOSED` → prázdno; `CUSTOM_HOURS` → tyto hodiny)
   2. `ScheduleException` pro salon (barberId = null) pro daný den
   3. `WorkingHours` barbera pro daný weekday
   4. `WorkingHours` salonu pro daný weekday
   5. nic → zavřeno
3. Konverze `startMinute/endMinute` + lokální datum → UTC instanty **přes timezone tenanta** (Luxon: `DateTime.fromObject({...}, { zone: tenant.timezone })`).
4. Načti busy intervaly: jeden dotaz na celý rozsah, `status IN (CONFIRMED, ARRIVED, COMPLETED)`, interval `startsAt → blockedUntil`.
5. Zavolej `computeSlots`.

**Výkon:** jeden DB roundtrip na pracovní dobu, jeden na výjimky, jeden na rezervace. Ne N+1 per den. Cache výsledku 30 s (`unstable_cache` s tagem `availability:{tenantId}:{barberId}`), invaliduj při každé změně rezervace/pracovní doby.

### 7.3 Edge cases, které MUSÍ být pokryté testem

| # | Případ | Očekávání |
|---|---|---|
| 1 | DST spring forward (29. 3. 2026, 02:00→03:00) | den má 23 h, žádný slot v neexistující hodině, žádný crash |
| 2 | DST fall back (25. 10. 2026, 03:00→02:00) | den má 25 h, žádné duplicitní sloty se stejným lokálním časem navázané na jiný UTC instant |
| 3 | Služba delší než zbytek pracovní doby | slot se nenabídne |
| 4 | Buffer nevejde do konce dne | slot se nenabídne (při `allowBufferOverflow: false`) |
| 5 | Rezervace přesně navazuje na jinou | druhá je platná (`[)` interval, ne `[]`) |
| 6 | `ScheduleException CLOSED` pro barbera | 0 slotů pro barbera, ostatní barbeři nedotčení |
| 7 | `ScheduleException CLOSED` pro salon | 0 slotů pro všechny |
| 8 | `CUSTOM_HOURS` výjimka | přepíše, nesloučí se s běžnou pracovní dobou |
| 9 | `minLeadTimeMinutes = 60`, teď 14:05 | první slot ≥ 15:15 (grid 15 min) |
| 10 | `maxAdvanceDays = 60` | den 61 vrací prázdno |
| 11 | Zrušená rezervace | uvolní slot |
| 12 | `NO_SHOW` rezervace | uvolní slot (historie zůstává, čas ne) |
| 13 | Barber s per-barber `durationMinutes` override | grid respektuje override, ne default služby |
| 14 | Dva `WorkingHours` záznamy pro stejný den (dopolední + odpolední směna s pauzou) | dva bloky slotů s dírou mezi nimi |
| 15 | Pracovní doba 09:00–18:00, granularita 15, služba 45 | poslední slot 17:15 |

---

## 8. VYTVOŘENÍ REZERVACE — TRANSAKČNÍ TOK

```
createBooking(input) → Result<Appointment, BookingError>
```

**Vstup validuj Zodem** na hranici serveru: `barberId`, `serviceId`, `startsAt` (ISO), `clientName`, `clientPhone`, `clientNote?`, `idempotencyKey`, `consentAcknowledged: true`.

**Pořadí kroků — nezaměňuj:**

1. **Rate limit:** max 3 rezervace / telefon / 24 h, max 10 requestů / IP / minuta. Překročení → `RATE_LIMITED`.
2. **Idempotence:** `idempotencyKey` (UUID generovaný v klientovi při otevření wizardu). Pokud už existuje appointment s tímto klíčem, vrať ho — nevytvářej druhý. Klíč drž v samostatné tabulce nebo unique indexu.
3. **Normalizace telefonu** na E.164 (`libphonenumber-js`, region CZ). Neplatné → `INVALID_PHONE`.
4. **Serverový přepočet všeho:** délka, buffer, cena — vždy z DB, **nikdy z klienta**. Klient posílá jen ID a čas.
5. **Ověření platnosti slotu** přes availability engine (obrana proti "starému" UI a proti přímému volání API).
6. **Transakce:**
   - `SET LOCAL app.tenant_id`
   - upsert `Client` podle `(tenantId, phoneE164)`; pokud `isBlocked` → `CLIENT_BLOCKED`
   - `INSERT Appointment` se snapshoty a `blockedUntil`
   - `INSERT AuditLog`
   - naplánuj notifikace (`NotificationLog` se `scheduledFor`) — **v téže transakci**, odeslání až jobem
7. **Odchycení `23P01`** (exclusion violation) → `SLOT_TAKEN` + 3 nejbližší alternativní sloty v response.
8. **Po commitu:** invaliduj cache dostupnosti, pošli okamžité potvrzení (fire-and-forget, selhání e-mailu nesmí rollbacknout rezervaci).

**Chybové kódy** (typované, žádné stringy volně v kódu): `SLOT_TAKEN`, `SLOT_INVALID`, `RATE_LIMITED`, `INVALID_PHONE`, `CLIENT_BLOCKED`, `SERVICE_INACTIVE`, `BARBER_INACTIVE`, `LEAD_TIME_VIOLATION`, `HORIZON_VIOLATION`, `TENANT_SUSPENDED`.

### Zrušení a přesun klientem

- `/r/[publicToken]` — bez loginu. Token je náhodný, neuhodnutelný, jeden na rezervaci.
- Zrušení povoleno, pokud `now < startsAt - cancelDeadlineHours` a `allowClientCancel`.
- Přesun = zrušení + nová rezervace v jedné transakci, se zachováním `clientId` a přidáním `AuditLog` s odkazem na původní ID.
- Po zrušení **vždy** spusť waitlist matching (§9).
- Po deadlinu ukaž telefon na salon, ne mrtvé tlačítko.

---

## 9. WAITLIST — jediná "chytrá" feature v1

### Zápis
Klient na obsazeném dni klikne "Ozvat se, až se uvolní" → zadá službu, volitelně barbera, rozsah dat (default: nejbližších 14 dní), část dne. Ukládá se `WaitlistEntry` se `status = ACTIVE`. Bez registrace, identita = telefon.

### Matching (spouští se při každém uvolnění slotu — zrušení, přesun, změna pracovní doby)

```
onSlotFreed(tenantId, barberId, freedInterval):
  1. Najdi ACTIVE entries kde:
       - dateFrom <= lokální datum uvolněného slotu <= dateTo
       - barberId je null NEBO == barberId
       - partOfDay odpovídá (MORNING <12:00, AFTERNOON 12:00–17:00, EVENING >=17:00)
       - efektivní délka služby + buffer se do uvolněného slotu vejde
       - client.isBlocked = false
  2. Seřaď: createdAt ASC  (FIFO, žádné skryté preference)
  3. Podle Tenant.waitlistMode:
       SEQUENTIAL (default): nabídni PRVNÍMU, status → OFFERED,
         vygeneruj offerToken, offerExpiresAt = now + waitlistOfferTtlMinutes,
         ulož offeredSlotStartsAt, pošli e-mail s odkazem
       BROADCAST: nabídni prvním 5 současně, kdo první klikne, bere
  4. Cron kontroluje expirace: OFFERED + offerExpiresAt < now
       → offerCount++, status → ACTIVE (zkus dalšího) nebo EXPIRED po 3 marných nabídkách
```

### Přijetí nabídky
`/w/[offerToken]` → zobrazí termín + potvrzovací tlačítko → **projde stejným `createBooking` tokem** včetně EXCLUDE constraintu (v BROADCAST režimu prohraje ten druhý a dostane hezkou zprávu). Při úspěchu `WaitlistEntry.status = CONVERTED`, `Appointment.source = WAITLIST`.

**Guardraily:** klient může mít max 3 aktivní waitlist entries; entry se automaticky `EXPIRED` po `dateTo`; nabídka se nikdy neposílá na slot, který začíná dřív než `minLeadTimeMinutes`.

---

## 10. NOTIFIKACE

```ts
interface NotificationChannel {
  readonly type: NotificationChannelType;
  send(msg: OutboundMessage): Promise<{ providerId: string }>;
}
```

- `EmailChannel` — Resend + React Email. Implementuj.
- `SmsChannel` — `throw new NotImplementedError()`. Neimplementuj, jen připrav.
- `NotificationService.dispatch(template, context)` vybere kanály podle `tenant` nastavení a dostupnosti (klient bez e-mailu → SKIPPED s důvodem, ne crash).

### Šablony v1
| Template | Kdy | Kanál |
|---|---|---|
| `booking_confirmed` | okamžitě | EMAIL |
| `reminder_24h` | T−24 h | EMAIL (SMS ve v2) |
| `reminder_2h` | T−2 h | EMAIL (SMS ve v2) |
| `booking_cancelled_by_client` | okamžitě | EMAIL (klientovi i salonu) |
| `booking_cancelled_by_salon` | okamžitě | EMAIL |
| `booking_rescheduled` | okamžitě | EMAIL |
| `waitlist_offer` | při matchi | EMAIL |
| `waitlist_expired` | po 3 marných nabídkách | EMAIL |

**Každý e-mail obsahuje:** co, kdy, kde, s kým, cena, adresa + odkaz na mapu, tlačítko "Přesunout / Zrušit" (`/r/[token]`), politika rušení textem, kontaktní telefon.

**Idempotence:** unique `(appointmentId, template)` v `NotificationLog`. Cron nesmí poslat připomínku dvakrát ani po redeploy.

---

## 11. SCHEDULER

Vercel Cron, `/api/cron/*`, chráněno `CRON_SECRET` v headeru.

| Job | Frekvence | Co dělá |
|---|---|---|
| `dispatch-notifications` | každých 5 min | vezme `NotificationLog` se `status = QUEUED` a `scheduledFor <= now`, pošle, zapíše výsledek. Batch 50, `FOR UPDATE SKIP LOCKED`. |
| `expire-waitlist-offers` | každých 5 min | expirace nabídek, posun na dalšího |
| `expire-waitlist-entries` | denně 03:00 | entries po `dateTo` → EXPIRED |
| `mark-no-shows` | každou hodinu | `CONFIRMED` rezervace starší než `endsAt + 2 h` → připraví návrh, **NEMĚNÍ status automaticky** — vytvoří upozornění v adminu. Označení no-show je vždy lidské rozhodnutí. |

Všechny joby musí být idempotentní a bezpečné při paralelním běhu.

---

## 12. API / SERVER ACTIONS

**Pravidlo:** admin mutace = Server Actions. Veřejné čtení = Route Handlers (cacheovatelné, volatelné z client komponent).

```
GET  /api/public/availability?serviceId=&barberId=&from=&to=   → sloty
POST /api/public/bookings                                       → createBooking
GET  /api/public/booking/[token]                                → detail
POST /api/public/booking/[token]/cancel
POST /api/public/booking/[token]/reschedule
POST /api/public/waitlist
POST /api/public/waitlist/[offerToken]/accept
POST /api/public/waitlist/[offerToken]/decline
GET  /api/cron/*
```

Každý handler: Zod parse → tenant kontext → business logika → typovaná response. Žádná logika v handleru samotném, ta je v `src/server/`.

---

## 13. STRÁNKY

### Veřejné (dark theme, na subdoméně tenanta)
```
/                  landing: hero, služby s cenami, tým, otevírací doba, mapa, CTA
/rezervace         4-krokový wizard (§14.2)
/rezervace/hotovo  potvrzení + co bude následovat + přidat do kalendáře (.ics)
/r/[token]         detail rezervace, zrušit, přesunout
/w/[offerToken]    nabídka z waitlistu
/gdpr, /podminky   statické
```

### Admin (light theme, `/app`)
```
/app                     redirect na /app/dnes (BARBER) nebo /app/kalendar (OWNER/MANAGER)
/app/dnes                mobilní chronologický seznam dneška
/app/kalendar            denní/týdenní kolonový view
/app/klienti             seznam + detail (historie, no-show, poznámka, GDPR export/výmaz)
/app/sluzby              CRUD služeb, délky, buffery, ceny, per-barber overrides
/app/tym                 barbeři, pracovní doba, výjimky/dovolené
/app/waitlist            aktivní entries, ruční nabídnutí
/app/nastaveni           branding, policy, notifikace, doména
/app/statistiky          vytíženost, tržby, no-show rate, top služby, top barbeři
/app/onboarding          5-krokový průvodce pro nový tenant
```

**Onboarding (kritický pro SaaS konverzi — cíl pod 10 minut):**
1. Název + adresa + timezone → 2. Otevírací doba → 3. První barber → 4. 3 služby (přednabídnout typické: Střih 45 min/450 Kč, Střih + vousy 60 min/650 Kč, Úprava vousů 30 min/300 Kč) → 5. Ukázat rezervační odkaz + "zkusit rezervaci"

---

## 14. DESIGN

### 14.1 Tokeny

Tailwind v4 `@theme` v `globals.css`. Dvě palety: `.theme-public` (dark) a `.theme-admin` (light).

```css
@theme {
  /* PUBLIC — dark, barbershop */
  --color-base:      #0B0B0C;
  --color-surface:   #16161A;
  --color-surface-2: #1F1F24;
  --color-border:    #2A2A2E;
  --color-fg:        #F5F5F4;
  --color-fg-muted:  #A1A1A6;
  --color-accent:    #C8963E;   /* mosaz — přepisovatelné Tenant.accentColor */
  --color-accent-fg: #0B0B0C;

  /* ADMIN — light, čitelnost 8 h denně */
  --color-admin-bg:      #FAFAF9;
  --color-admin-surface: #FFFFFF;
  --color-admin-border:  #E7E5E4;
  --color-admin-fg:      #1C1917;

  /* stavy rezervace v kalendáři */
  --color-status-confirmed: #3B82F6;
  --color-status-arrived:   #3E9B5F;
  --color-status-completed: #78716C;
  --color-status-noshow:    #C4413A;
  --color-status-cancelled: #D6D3D1;

  --font-display: "Bebas Neue", system-ui;  /* uppercase, kondenzovaný */
  --font-sans:    "Inter", system-ui;

  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 14px;
}
```

**Pravidla:**
- Veřejná část dark, admin kalendář **light** — 6 barevných statusů se v dark režimu nedá rozlišit.
- `--font-display` **jen** na H1/H2 a čísla ve statistikách. Nikdy na body text ani do formulářů.
- `Tenant.accentColor` přepisuje `--color-accent` inline stylem na `<html>`. Ověř kontrast; při nedostatečném kontrastu vůči `--color-base` použij fallback a zaloguj varování v adminu.
- Animace max 200 ms. Žádné fullscreen loadery mezi kroky wizardu — jen skeleton na časové mřížce.
- Min. tap target 44×44 px v celém admin i public UI.

### 14.2 Rezervační wizard — **barber-first**

```
KROK 1 — KDO
  Karty barberů: fotka, jméno, "Nejbližší volno: dnes 16:30" (server-computed).
  První karta: "Je mi to jedno — nejdřív volný termín".
  Tap = okamžitý přechod, žádné tlačítko Další.

KROK 2 — CO
  Seznam služeb (radio karty): název, délka, cena. Per-barber ceny z kroku 1.
  Popis služby v collapsible, sbalený.

KROK 3 — KDY
  Horizontální strip dnů (7 najednou, swipe), obsazené dny šedé + badge "Plno".
  Pod ním grid časů ve 3 sloupcích, sekce Dopoledne / Odpoledne / Večer.
  Default: nejbližší den s volnem, ne dnešek.
  U plného dne inline CTA: "Chci vědět, až se uvolní" → waitlist.

KROK 4 — POTVRZENÍ
  Rekapitulace (editovatelná — tap na řádek = návrat na krok).
  Pole: Jméno*, Telefon*, E-mail (volitelný, s vysvětlením "pro potvrzení"),
        Poznámka (volitelná, collapsible).
  Politika rušení plným textem, ne odkazem.
  Checkbox souhlasu se zpracováním údajů.
  CTA: "Rezervovat na [den] v [čas]" — konkrétní, ne "Potvrdit".
```

**Napříč všemi kroky:**
- Sticky bottom bar (mobil): `barber · služba · cena` + primární CTA
- Progress 1–4, zpět bez ztráty stavu, stav v URL search params (shareable, survives reload)
- Žádná registrace. Nikde.
- **Cena viditelná od kroku 2 do konce.** Nikdy neschovávej cenu do posledního kroku.

### 14.3 Potvrzovací obrazovka

Musí explicitně odpovědět na "co teď?": potvrzení e-mailem hned, připomínka den předem, přesun možný do X hodin před termínem, tlačítko `.ics`, adresa s odkazem na mapu, telefon na salon.

**Klient BEZ e-mailu** (pole je volitelné) nedostane potvrzení ani `publicToken`, takže si rezervaci nemůže online zrušit ani přesunout — ve v1 bez SMS to jinak nejde. Obrazovka to MUSÍ říct na rovinu, ne to zamlčet: rekapitulace termínu velkým textem k opsání, výslovná věta, že potvrzení nepřijde, a telefon na salon jako primární akce pro změny. Zároveň nabídni doplnění e-mailu jedním polem přímo tady — je to poslední moment, kdy klient ještě neodešel.

### 14.4 Admin kalendář

- Desktop: sloupec = barber, vertikální osa = čas, 15min mřížka, drag & drop pro přesun (s potvrzovacím dialogem a re-validací proti EXCLUDE), resize pro změnu délky.
- Klik na rezervaci → side panel: klient, historie, telefon (tel: link), poznámky, akce `Přišel` / `Nepřišel` / `Hotovo` / `Zrušit` / `Přesunout`.
- `+` v prázdném slotu → rychlé přidání (jméno, telefon, služba, `source = ADMIN`).
- Mobil: **žádný kalendář.** Chronologický seznam dneška, velké karty, jedním tapem změna statusu, telefon a navigace jako přímé akce.

---

## 15. AUTH & OPRÁVNĚNÍ

Auth.js v5, Prisma adapter, **magic link přes Resend** (žádná hesla ve v1). Session v DB.

| Akce | OWNER | MANAGER | BARBER |
|---|---|---|---|
| Vidí všechny rezervace | ✅ | ✅ | jen své |
| Vytvoří/změní rezervaci | ✅ | ✅ | jen své |
| Klienti — čtení | ✅ | ✅ | ✅ |
| Klienti — GDPR výmaz | ✅ | ❌ | ❌ |
| Služby, ceny | ✅ | ✅ | ❌ |
| Tým, role, pozvánky | ✅ | ❌ | ❌ |
| Pracovní doba | ✅ | ✅ | jen svou |
| Nastavení tenanta, doména | ✅ | ❌ | ❌ |
| Statistiky | ✅ | ✅ | jen své |

Kontrola oprávnění **v server layeru**, ne jen skrytím UI. Napiš `requireRole(roles: Role[])` helper a použij ho v každé action. Chybějící kontrola = failed review.

---

## 16. BEZPEČNOST A GDPR

- Zod validace na každé hranici. Nikdy nevěř klientovi u ceny, délky, tenantId.
- Rate limiting: Upstash Redis nebo in-memory s Vercel KV fallbackem. Limity v §8.
- `publicToken` a `offerToken`: min. 32 bajtů entropie, `crypto.randomUUID()` nebo `nanoid(32)`. Nikdy sekvenční ID v URL.
- **Hygiena tokenů v URL** (platí trvale, ne jen pro jednu fázi). Token je autorizační údaj a celá URL uniká přes `Referer` při každém outbound requestu, přes error reporting a přes indexaci:
  - token **jen v cestě**, nikdy v query parametru
  - `Referrer-Policy: no-referrer` a `X-Robots-Tag: noindex, nofollow` na všech routách s tokenem (`/r/*`, `/w/*`)
  - `rel="noreferrer noopener"` na každém outbound odkazu z těchto stránek
  - analytika a error reporting scrubují token segment; token se nikdy neloguje v plné podobě
  - žádná externí služba (QR generátory, zkracovače URL) token nedostane
- IP jen jako hash (`sha256(ip + salt)`) v audit logu, nikdy plain.
- Retence: `Appointment` a `Client` 3 roky od poslední návštěvy, pak anonymizace (`name → "Smazaný klient"`, telefon a e-mail null, appointmenty zůstávají pro statistiky).
- GDPR akce v `/app/klienti/[id]`: **Export** (JSON se vším) a **Výmaz** (anonymizace, ne DELETE — rozbil by historii). Obojí do audit logu.
- Souhlas se zpracováním logován s timestampem a verzí textu podmínek.
- Bezpečnostní hlavičky: CSP, `X-Frame-Options: DENY` mimo embed routu, HSTS.

---

## 17. TESTY

**Definition of done bez testů neexistuje.**

### Unit (Vitest) — povinné
- `computeSlots` — všech 15 případů z §7.3, každý jako samostatný `it()`
- Resolver priority pracovní doby — 5 kombinací výjimek
- Normalizace telefonu — CZ formáty: `777123456`, `+420777123456`, `00420 777 123 456`, `777 123 456`, neplatné
- Waitlist matching — shoda barbera, části dne, délky služby, FIFO řazení
- Peníze — vždy integer Kč, žádný float nikde v codebase (přidej lint pravidlo)

### Integrační (Vitest + testovací DB) — povinné
- **Race condition:** dvě paralelní `createBooking` na stejný slot → přesně jedna uspěje, druhá dostane `SLOT_TAKEN`. Test musí volat obojí opravdu paralelně (`Promise.all`), ne sekvenčně.
- **Idempotence:** dvojí submit se stejným `idempotencyKey` → jedna rezervace.
- **Tenant izolace:** tenant B nevidí ani nezmění appointment tenanta A. Otestuj to i s vypnutým Prisma extensionem (RLS musí zachytit).
- **Notifikační idempotence:** dvojí běh cronu → jedna odeslaná připomínka.
- **Waitlist konverze:** zrušení → nabídka → přijetí → nová rezervace se `source = WAITLIST`.

### E2E (Playwright) — 3 scénáře
1. Klient projde celý wizard na mobilním viewportu (390×844) a dostane potvrzení
2. Klient zruší rezervaci přes `/r/[token]` a slot se objeví zpátky v dostupnosti
3. Owner projde onboardingem a dokončí ho pod 10 kroků

---

## 18. AKCEPTAČNÍ KRITÉRIA

Feature je hotová, když:

- [ ] Dvě paralelní rezervace stejného slotu → přesně jedna appointment v DB, druhá hezká chyba s alternativami
- [ ] Rezervační flow na mobilu dokončitelné do 30 s (změř Playwrightem)
- [ ] Žádný slot nabídnutý přes DST hranici není chybný (test 29. 3. i 25. 10. 2026)
- [ ] Tenant A nikdy nevidí data tenanta B — ověřeno testem s vypnutým extensionem
- [ ] Klient nikde nemusí vytvořit účet
- [ ] Cena a délka se počítají výhradně na serveru
- [ ] Připomínka se nikdy neodešle dvakrát, ani po redeploy
- [ ] Zrušení vždy spustí waitlist matching
- [ ] Lighthouse ≥ 90 Performance a ≥ 95 Accessibility na `/rezervace` (mobile)
- [ ] `pnpm typecheck && pnpm lint && pnpm test` čisté
- [ ] `docs/DECISIONS.md` obsahuje záznam o každém rozhodnutí, které jsi udělal mimo tuto specifikaci

---

## 19. POŘADÍ PRACÍ — ZASTAV NA KAŽDÉM CHECKPOINTU

**Fáze 0 — Skelet**
Repo, Next.js 15, TS strict, Tailwind v4, shadcn, Prisma, `.env.example`, CI (typecheck + lint + test).
→ *Checkpoint: `pnpm dev` běží, prázdná stránka, CI zelená.*

**Fáze 1 — Data + multi-tenancy**
Celé schéma z §5, raw migrace z §6, Prisma extension, RLS, middleware pro rozpoznání tenanta, seed script (2 tenanti, 3 barbeři, 5 služeb, pracovní doba, 20 rezervací).
→ *Checkpoint: testy tenant izolace zelené, EXCLUDE constraint ověřen ručním pokusem o kolizi.*

**Fáze 2 — Availability engine**
`compute.ts` + `resolve.ts` + všech 15 testů z §7.3. **Žádné UI.**
→ *Checkpoint: 15/15 testů zelených. Toto je nejdůležitější checkpoint projektu — nepokračuj, dokud není splněn.*

**Fáze 3 — Booking core**
`createBooking`, zrušení, přesun, idempotence, rate limiting, chybové kódy, integrační testy včetně race condition.

**Povinné navíc — centralizovaná invalidace cache.** Ruční `revalidateTag` v jednotlivých akcích je zakázaný: jedna zapomenutá cesta znamená, že systém nabízí obsazený slot a projeví se to až v produkci, protože čistý engine o cache neví. Invalidace jde přes **Prisma extension hook** na zápisech do `Appointment`, `WorkingHours`, `ScheduleException`, `Service`, `ServiceBarber` a `Barber` — stejný mechanismus jako tenant scoping, a stejně tak se nedá obejít zapomenutím. Plus integrační test: po `createBooking` už `resolveAvailability` daný slot nesmí vracet.
→ *Checkpoint: race condition test zelený, invalidační test zelený.*

**Fáze 4 — Veřejný wizard**
4 kroky, sticky bar, stav v URL, potvrzovací obrazovka, `/r/[token]`, `.ics`.
→ *Checkpoint: E2E scénář 1 a 2 zelené.*

**Fáze 5 — Notifikace + scheduler**
`NotificationChannel`, `EmailChannel`, 8 šablon, 4 cron joby, idempotence.
→ *Checkpoint: dvojí běh cronu neodešle duplikát.*

**Fáze 6 — Admin**
Kalendář, dnes, klienti, služby, tým, pracovní doba, nastavení, oprávnění.
→ *Checkpoint: BARBER nevidí rezervace jiných barberů.*

**Fáze 7 — Waitlist**
Zápis, matching, nabídka, přijetí, expirace, admin obrazovka.
→ *Checkpoint: integrační test konverze zelený.*

**Fáze 8 — Onboarding, statistiky, GDPR, polish**
Onboarding pod 10 min, statistiky, GDPR export/výmaz, Lighthouse, landing.

**Povinné navíc:** (1) **RUM** — zapni Vercel Speed Insights a ověř p75 LCP z reálného provozu. Lighthouse je laboratorní měření nad lokálním buildem; reálné LCP závisí na regionu databáze a cold startu tenant loaderu. (2) **Region databáze musí odpovídat regionu deploymentu** — ověř to a zapiš do `docs/DECISIONS.md`. Je to konfigurační rozhodnutí, které se zjišťuje špatně pozdě a projeví se jako plošná latence, kterou nikdo neumí přiřadit k příčině.
→ *Checkpoint: všechna kritéria z §18. **Konec v1 — od tady se dá prodávat.***

---

### v2 — druhá fáze projektu (§21)

**Fáze 9 — SMS + připomínkový engine** (§21.1, §21.2)
`SmsChannel` proti české bráně, kreditní systém tenanta, quiet hours, STOP/opt-out, transliterace diakritiky, konfigurovatelná kadence připomínek, potvrzení klientem, eskalace nepotvrzených.
→ *Checkpoint: SMS se nikdy neodešle mimo quiet hours, nikdy dvakrát, nikdy po vyčerpání kreditu, a nikdy klientovi s opt-outem.*

**Fáze 10 — Sync s externím kalendářem** (§21.3)
Google Calendar dvousměrně, ICS feed pro Apple/ostatní, `ExternalBusyEvent` do availability enginu, watch channels + renewal, 410 recovery, staleness policy.
→ *Checkpoint: barberova soukromá událost v Google Calendar zablokuje slot do 60 s; při rozpadlém syncu systém rezervuje dál a hlásí varování (fail-open), nikdy neukáže nulovou dostupnost.*

---

## 20. TVRDÁ PRAVIDLA

1. **Negeneruj sloty do DB.** Žádná tabulka `Slot`. Počítej je za běhu.
2. **Nikdy neobcházej EXCLUDE constraint.** Ani v testech, ani v seedu.
3. **Nikdy nedělej timezone matematiku ručně.** Vždy Luxon/date-fns-tz s IANA zónou tenanta.
4. **Peníze jsou `Int` v celých Kč.** Žádný `Float`, žádný `Decimal`, žádné haléře.
5. **Každý DB dotaz je scoped na tenanta.** Když píšeš `prisma.appointment.findMany` bez tenant kontextu, děláš to špatně.
6. **Klient nikdy neposílá cenu ani délku.** Jen ID a čas.
7. **Nepřidávej features mimo §2.** Nápady piš do `docs/BACKLOG.md`.
8. **Neinstaluj knihovnu, která není v §3, bez dotazu.** V otázce uveď, co řeší a jakou má váhu.
9. **Commity:** Conventional Commits, jeden commit = jedna logická změna, žádné `wip` v hlavní větvi.
10. **Když si nejsi jistý:** zastav a zeptej se s konkrétními variantami. Nehádej, netvoř "prozatímní" řešení, které pak zapomeneš vyměnit.
11. **Když najdeš chybu v této specifikaci** (a nějaká tam bude), napiš to nahlas a navrhni opravu. Nespravuj to tiše.

---

## 21. v2 — SMS, PŘIPOMÍNKY, KALENDÁŘ

> Tato sekce se **neimplementuje ve v1**. Čti ji ale před Fází 2, protože rozšiřuje datový model a availability engine musí být od začátku napsaný tak, aby přijal další zdroj busy intervalů.

### 21.1 SMS kanál

**Proč to vůbec děláme:** SMS mají ~98% open rate a jsou jediný kanál, který reálně srazí no-show. E-mailová připomínka barbershopu nestačí — klient si e-mail nepřečte. Tohle je feature, kvůli které tenant platí.

**Volba brány.** Použij českou bránu, ne Twilio (cena i doručitelnost do českých sítí). Kandidáti: **SmsManager.cz** (REST API + SDK pro běžné jazyky) nebo **SMSbrana.cz** (služba SMS Connect s vlastní dokumentací). Ceny v ČR se pohybují **od ~0,80 Kč za SMS** výš, konkurence v našem segmentu prodává SMS za 0,99–2,31 Kč. Implementuj přes adapter, ne přímo — bránu budeme měnit.

```ts
// src/lib/notifications/channels/sms/
//   SmsChannel.ts          implementuje NotificationChannel
//   providers/SmsManagerProvider.ts
//   providers/SmsBranaProvider.ts
//   segments.ts            výpočet počtu segmentů a ceny
//   transliterate.ts       diakritika → ASCII
interface SmsProvider {
  send(to: string, body: string, senderId?: string): Promise<{ providerId: string }>;
  // volitelně: doručenky přes webhook
}
```

#### Kritické detaily, které rozhodují o ceně a funkčnosti

**1. Diakritika = dvojnásobná cena.** GSM-7 kódování zvládne 160 znaků na segment. České znaky (ěščřžýáíé) vynutí UCS-2, kde je **70 znaků na segment** — takže „Pripominame Vas termin zitra v 16:30 u Marka" projde na jednu SMS, zatímco „Připomínáme Váš termín zítra v 16:30 u Marka" je na dvě. Některé české brány navíc s interpunkcí a diakritikou pracují omezeně.

→ **Řešení:** `Tenant.smsStripDiacritics: Boolean @default(true)`. Transliteruj přes `unidecode`/vlastní mapu. V adminu ukaž **live náhled odesílané SMS + počet segmentů + cenu** při editaci šablony. Tenant musí vidět, že mu zapnutá diakritika zdvojnásobí náklady.

**2. Sender ID vs. odpovědi.** Alfanumerický odesílatel (`PEPA BARBER`) vypadá profesionálně, ale **není na něj možné odpovědět**. Číselný odesílatel odpovědi umožňuje, ale vypadá anonymně. To znamená:

→ Feature „Odpověz A pro potvrzení" (§21.2) **vyžaduje two-way číslo a příchozí webhook**. Pokud brána v tarifu two-way nemá, potvrzování musí jít přes odkaz, ne přes odpověď. **Toto je rozhodnutí, které si nech potvrdit před implementací** — má to cenový i UX dopad.

**3. Kreditní systém — bez něj to prodělá.** SMS je variabilní náklad na tenanta. Bez limitu ti jeden tenant s 800 rezervacemi měsíčně vygeneruje účet, který nepokryje jeho tarif.

```prisma
model SmsWallet {
  id            String @id @default(cuid())
  tenantId      String @unique
  balanceCredits Int   @default(0)      // 1 kredit = 1 segment
  monthlyIncluded Int  @default(0)      // z tarifu, resetuje se 1. dne
  usedThisMonth  Int  @default(0)
  lowBalanceNotifiedAt DateTime?
  autoFallbackToEmail Boolean @default(true)

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
}

model SmsUsageLog {
  id         String @id @default(cuid())
  tenantId   String
  notificationLogId String @unique
  segments   Int
  costHaler  Int              // nákladová cena v halířích, pro tvoji marži
  createdAt  DateTime @default(now())
  @@index([tenantId, createdAt])
}
```

Chování při vyčerpání: `autoFallbackToEmail = true` → pošli e-mail, zaloguj `SKIPPED_NO_CREDIT`, upozorni ownera. Nikdy netich selhávej. Při zbývajících < 50 kreditech pošli ownerovi varování (max 1× za 7 dní).

**4. Quiet hours.** Žádná SMS mezi 21:00 a 8:00 lokálního času tenanta. Když by připomínka T−2 h spadla do quiet hours, **nepřesouvej ji dopředu na ráno, pokud by dorazila po termínu** — takovou připomínku přeskoč a zaloguj `SKIPPED_QUIET_HOURS`. Připomínku T−24 h posuň na 8:00.

**5. Opt-out.** Každá první SMS klientovi obsahuje `Odhlaseni: odpoved STOP`. Příchozí `STOP` → `Client.smsOptOutAt = now()`, potvrzovací SMS o odhlášení, a napříště jen e-mail. Opt-out je per tenant, ne globálně. Přidej do `Client`:

```prisma
smsOptOutAt      DateTime?
smsConsentAt     DateTime?
```

Transakční připomínka k existující rezervaci je oprávněný zájem, marketingová SMS vyžaduje souhlas — **nemíchej to do jednoho kanálu.** Marketing ve v2 vůbec neděláme.

**6. Doručenky.** Pokud brána umí delivery reports, přijímej je webhookem a ukládej do `NotificationLog.status` (`SENT` → `DELIVERED` / `FAILED`). Nedoručené číslo 3× po sobě → označ `Client.phoneInvalid = true` a upozorni v adminu.

### 21.2 Připomínkový engine v2

Nahrazuje fixní T−24 h / T−2 h z v1 konfigurovatelným pipeline.

```prisma
model ReminderRule {
  id          String @id @default(cuid())
  tenantId    String
  offsetMinutes Int                    // negativní = před termínem: -1440, -120
  channel     NotificationChannelType  // EMAIL | SMS
  template    String
  isActive    Boolean @default(true)
  requiresConfirmation Boolean @default(false)
  onlyForNewClients    Boolean @default(false)  // visitCount == 0
  onlyIfPriceOverCzk   Int?                     // drahé služby hlídej víc

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, isActive])
}
```

**Default sada pro nový tenant** (vychází z toho, co v praxi funguje — tříbodový kontakt srazil v jednom shopu no-show z 18 % na 6 % za měsíc):

| Offset | Kanál | Účel |
|---|---|---|
| ihned | EMAIL | potvrzení s detaily a odkazem na přesun |
| −24 h | SMS | hlavní připomínka, `requiresConfirmation: true` |
| −2 h | SMS | „za 2 hodiny", zachytí zapomnětlivce i pozdní příchody |

**Potvrzení klientem.** Přidej `Appointment.confirmedByClientAt DateTime?`. Potvrzení přes:
- odkaz `/r/[token]/potvrdit` (funguje vždy)
- odpověď `A` / `ANO` na SMS (jen s two-way číslem — viz §21.1/2)

Potvrzené rezervace mají výrazně vyšší docházku, takže **nepotvrzené jsou pracovní seznam pro personál**, ne dekorace:

**Eskalace.** Nový cron `escalate-unconfirmed` (každých 30 min): rezervace, která má `requiresConfirmation` pravidlo, není potvrzená a začíná za < 3 h → objeví se v adminu v panelu „Nepotvrzeno — zavolat" s `tel:` odkazem, seřazeno podle času. Žádná automatická akce, jen viditelnost.

**Provázání s waitlistem.** Když klient na připomínku odpoví `ZRUSIT` (nebo klikne zrušit), okamžitě se spustí waitlist matching (§9). Tohle je nejcennější kombinace v celém systému: čím dřív klient zruší, tím větší šance slot zaplnit — waitlist zaplní 60–70 % uvolněných slotů.

**Šablony jako data, ne kód.** `ReminderRule.template` odkazuje na `NotificationTemplate` s tenant-override:

```prisma
model NotificationTemplate {
  id        String @id @default(cuid())
  tenantId  String?          // null = systémový default
  key       String           // "reminder_24h"
  channel   NotificationChannelType
  subject   String?          // jen EMAIL
  body      String           // {{clientName}}, {{barberName}}, {{time}}, {{serviceName}}, {{priceCzk}}, {{cancelUrl}}, {{confirmUrl}}, {{salonPhone}}
  @@unique([tenantId, key, channel])
}
```

Renderuj přes whitelist proměnných, **ne přes eval nebo obecný template engine** — je to uživatelský vstup. Validuj, že šablona neobsahuje neznámou proměnnou (fail při ukládání, ne při odesílání).

### 21.3 Sync s externím kalendářem

**Toto je nejrizikovější feature v celém produktu.** Externí kalendář se stává vstupem do výpočtu dostupnosti — když sync selže, buď dvojitě rezervuješ barberův soukromý čas, nebo ukážeš nulovou dostupnost a přijdeš o tržbu. Čti celou sekci, než napíšeš první řádek.

#### Směry a rozsah

| Směr | Co to dělá | Priorita |
|---|---|---|
| **Outbound** (rezervace → externí kalendář) | Barber vidí rezervace ve svém telefonu | snadné, udělej první |
| **Inbound** (externí událost → blokace slotu) | Barberova soukromá schůzka zablokuje termín | cenné a nebezpečné, udělej druhé |

#### Model

```prisma
model CalendarConnection {
  id           String @id @default(cuid())
  tenantId     String
  barberId     String @unique
  provider     CalendarProvider
  externalCalendarId String
  accessToken  String        // šifrovaně (AES-GCM, klíč z env), NIKDY plain
  refreshToken String
  tokenExpiresAt DateTime?
  syncToken    String?       // Google incremental sync
  channelId    String?       // watch channel
  channelToken String?       // ověřovací token pro X-Goog-Channel-Token
  channelExpiresAt DateTime?
  lastSyncedAt DateTime?
  lastSyncError String?
  syncDirection SyncDirection @default(BOTH)
  blockOnBusy   Boolean @default(true)   // inbound blokace zapnutá?
  isActive     Boolean @default(true)

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  barber Barber @relation(fields: [barberId], references: [id], onDelete: Cascade)
  events ExternalBusyEvent[]
}

enum CalendarProvider { GOOGLE ICS }
enum SyncDirection { INBOUND OUTBOUND BOTH }

model ExternalBusyEvent {
  id           String @id @default(cuid())
  tenantId     String
  connectionId String
  barberId     String
  externalId   String
  startsAt     DateTime @db.Timestamptz(3)
  endsAt       DateTime @db.Timestamptz(3)
  isAllDay     Boolean  @default(false)
  transparency String?  // "transparent" = volno, IGNORUJ takové události
  // Titul NEUKLÁDÁME. Soukromí barbera + GDPR. V adminu se zobrazí "Soukromá událost".
  updatedAt    DateTime @updatedAt

  connection CalendarConnection @relation(fields: [connectionId], references: [id], onDelete: Cascade)
  @@unique([connectionId, externalId])
  @@index([tenantId, barberId, startsAt])
}
```

`Appointment` dostane `externalEventId String?` pro outbound update/delete.

#### Zapojení do availability enginu

`resolve.ts` skládá `busyIntervals` ze **dvou** zdrojů: `Appointment` (jako v v1) + `ExternalBusyEvent` (kde `connection.blockOnBusy = true`, `isActive = true`, `transparency != 'transparent'`).

Celodenní událost → blokuje celý pracovní den barbera (ne 00:00–24:00 UTC — převeď na lokální den tenanta).

> Proto musí být `computeSlots` už ve v1 napsaný tak, že bere `busyIntervals: Interval[]` a je mu jedno, odkud pocházejí. **Tohle je jediný důvod, proč tuhle sekci čteš před Fází 2.**

#### Google Calendar — jak to reálně funguje

Nedělej naivní polling. Kombinace push + incremental sync + záložní poll:

1. **OAuth** per barber, scope `https://www.googleapis.com/auth/calendar.events`. Access token vydrží hodinu, refresh token rotuje — potřebuješ refresh callback a retry.
2. **Watch channel:** `POST /calendars/{id}/events/watch` s `id` (UUID), `type: "web_hook"`, `address` (verifikovaná HTTPS domain registrovaná v Google Cloud console) a `token`.
3. **Push notifikace neobsahuje data** — je to jen ping „něco se změnilo". Po pingu musíš spustit incremental sync.
4. **Ověř `X-Goog-Channel-Token`** proti uloženému `channelToken` na každém requestu. Neshoda → zahoď request. Nejčastější příčina falešných chyb je stale channel z předchozího deploye.
5. **Incremental sync:** `events.list` se `syncToken` z posledního plného syncu. `nextSyncToken` přijde **jen na poslední stránce** — musíš odstránkovat celý výsledek, jinak token nikdy nezískáš a děláš full sync pořád.
6. **`syncToken` nelze kombinovat s filtry** (`q`, `timeMin`, `timeMax`) — vrátí 400. A `singleEvents` musí být stejné jako u initial syncu, jinak taky 400. Zvol `singleEvents: true` a drž se toho.
7. **410 GONE** = token je neplatný (expirace, změna ACL). Zahoď token, udělej full sync jen pro tuto connection, nedotýkej se ostatních.
8. **Channel expiruje** — typicky v řádu dnů. Cron `renew-calendar-channels` (denně) obnoví vše, co expiruje do 48 h. Bez toho notifikace **tiše přestanou chodit** a ty to nezjistíš.
9. **Záložní poll** každou hodinu pro connections, kde `lastSyncedAt` je starší než 90 min — chytá zmeškané pushe.
10. **Rate limit** Calendar API je 600 dotazů/min/uživatel. Při hromadném resyncu použij frontu s backoffem, ne `Promise.all` nad všemi tenanty.

#### Apple / ostatní — buď realistický

Pro iCloud neexistuje použitelné veřejné API pro dvousměrný sync. **Neslibuj to.** Řešení:
- **Outbound:** vygeneruj per-barber ICS feed na `/api/ics/[barberSecretToken]`, který si barber přidá jako odběr v Apple Calendar / Outlook. Read-only, Apple si ho tahá po svém (často s hodinovým+ zpožděním) — **napiš to do UI**, ať to není podpora ticket.
- **Inbound:** volitelný odběr cizí ICS URL, polling každých 30 min. Do `ExternalBusyEvent` stejně jako Google.

#### Staleness policy — rozhodnutí, které musíš udělat vědomě

Když inbound sync selhává, co dělat s dostupností?

| Politika | Riziko |
|---|---|
| **Fail-open** (ignoruj externí blokace, rezervuj dál) | barber může dostat rezervaci na čas, kdy má soukromou schůzku |
| **Fail-closed** (blokuj vše nejisté) | 0 volných slotů, tenant ztrácí tržbu a volá ti |

**Doporučení: fail-open**, protože ztracená rezervace je pro tenanta horší než přesunutá soukromá schůzka, a fail-closed vypadá jako rozbitý systém. Ale:
- výrazný **warning banner v adminu** („Sync s Google Calendar nefunguje od 14:32, externí události se momentálně nezobrazují")
- e-mail ownerovi, když je sync stale > 6 h
- `ExternalBusyEvent` starší než 24 h bez syncu **stále blokuje** (poslední známý stav je lepší než nic) — fail-open se týká jen nových událostí, o kterých nevíme

#### Deduplikace — povinné, jinak nekonečná smyčka

Outbound zápis do Google vytvoří event → push notifikace → inbound sync ho vidí jako externí blokaci → zablokuje vlastní rezervaci → chaos.

**Řešení:** do outbound eventu zapiš `extendedProperties.private.barberAppId = <appointmentId>` a v inbound syncu **každou událost s tímto polem zahoď**. Otestuj to. Tohle je chyba, kterou udělá 90 % implementací.

#### GDPR

Sync externího kalendáře znamená čtení osobních dat barbera. Potřebuješ: explicitní souhlas při OAuth s vysvětlením, co ukládáš (**jen časové rozsahy, ne tituly ani účastníky**), možnost odpojit jedním klikem s okamžitým smazáním všech `ExternalBusyEvent`, a záznam v audit logu o připojení i odpojení.

#### Testy v2 (povinné)

- SMS: segmentace s diakritikou i bez, quiet hours na hranici 21:00/8:00, vyčerpaný kredit → fallback na e-mail, STOP → opt-out, opt-out je per-tenant
- Připomínky: pravidlo `onlyForNewClients` se neaplikuje na klienta s `visitCount > 0`; eskalace nepotvrzených; žádný duplikát po redeploy
- Kalendář: dedup přes `barberAppId` (outbound event nezablokuje vlastní rezervaci), 410 recovery resetuje jednu connection a ne ostatní, expirovaný channel se obnoví, celodenní událost zablokuje lokální den správně přes DST hranici, stale sync = fail-open s varováním

---

## PŘÍLOHA — Seed data (použij pro vývoj)

```
Tenant "Pepa Barber" (slug: pepa, Chomutov, Europe/Prague, accent #C8963E)
  Barbeři: Marek (Po–Pá 9–18), Tomáš (Út–So 11–20, pauza 14–15)
  Služby:
    Střih                45 min / 450 Kč / buffer 5
    Střih + vousy        60 min / 650 Kč / buffer 10
    Úprava vousů         30 min / 300 Kč / buffer 5
    Dětský střih         30 min / 300 Kč / buffer 5
    Holení břitvou       45 min / 550 Kč / buffer 10
  Override: Tomáš — Střih 40 min / 500 Kč
  Výjimky: státní svátek (CLOSED celý salon), Marek dovolená 5 dní
  20 rezervací v příštích 14 dnech, různé statusy
  3 waitlist entries

Tenant "Barber Brno" (slug: brnobarber) — minimální data, existuje jen pro testy izolace
```
