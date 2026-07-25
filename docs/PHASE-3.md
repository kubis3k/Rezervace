# BUILD FÁZE 3 — BOOKING CORE

<!-- CANONICAL · PHASE-3 v2.0 · 2026-07-25 -->

> Navazuje na `docs/SPEC.md` (§8, §19) a `docs/PHASE-2.md`. Když si dokumenty odporují, platí tento pro fázi 3 a **řekni mi to nahlas**.
>
> **Druhá nejrizikovější fáze projektu.** Fáze 2 rozhodovala o tom, jestli systém nabízí správné termíny. Fáze 3 rozhoduje o tom, jestli je umí bezpečně zapsat. Chyby v této fázi se neprojeví jako spadlá aplikace, ale jako dva klienti v jednom křesle v sobotu ve 14:00 — a to zjistíš od tenanta telefonem, ne z logu.
>
> **Rozsah:** server-side booking logika, invalidace cache, testy. **Žádné UI, žádný admin, žádné odesílání notifikací, žádná waitlist logika** (jen hook point).

---

## 0. PREREQUISITES

Ověř. Cokoliv chybí → **zastav a nahlas, nedoplňuj sám**:

- [ ] Fáze 2 uzavřená: 24 testů zelených, `test:tz` ve třech zónách
- [ ] `resolveAvailability` a `computeSlots` mají finální kontrakt podle `docs/PHASE-2.md` §2
- [ ] EXCLUDE constraint `appointment_no_overlap` funguje (ověř ručně, nevěř migraci)
- [ ] RLS aktivní, aplikace se připojuje pod ne-owner rolí bez `BYPASSRLS`
- [ ] Prisma tenant extension hodí výjimku bez tenant kontextu
- [ ] `AsyncLocalStorage` tenant kontext funguje i uvnitř `$transaction`

**Na rozdíl od Fáze 2 tady schéma měnit MŮŽEŠ** — potřebuješ dva nové modely (§2.2). Jiné změny než ty popsané ale ne.

---

## 1. CO STAVÍŠ

```
src/server/booking/
  createBooking.ts        hlavní transakční tok
  cancelBooking.ts
  rescheduleBooking.ts
  transitions.ts          stavový automat, ČISTÁ funkce
  errors.ts               typované chybové kódy
  idempotency.ts          claim / complete / release
  alternatives.ts         3 nejbližší sloty při SLOT_TAKEN
  onSlotFreed.ts          HOOK POINT pro Fázi 7, ve v1 no-op
src/server/phone.ts       normalizace na E.164
src/server/rateLimit.ts   abstrakce + Redis + in-memory pro testy
src/server/cache/
  invalidation.ts         queue + flush po commitu
  prismaCacheExtension.ts automatická invalidace na zápisech
src/server/audit.ts       zápis AuditLog

tests/
  transitions.test.ts
  phone.test.ts
  createBooking.test.ts
  race.test.ts            SAMOSTATNĚ — potřebuje víc DB spojení
  cancelReschedule.test.ts
  idempotency.test.ts
  invalidation.test.ts
```

---

## 2. TYPY A SCHÉMA

### 2.1 Chybové kódy

```ts
export type BookingErrorCode =
  | "INVALID_INPUT"         // 400, Zod validace; vracej field-level detail,
                            //      ale nikdy surové Zod interní zprávy
  | "CONSENT_REQUIRED"      // 400, consentAcknowledged !== true
                            //      SAMOSTATNÝ kód, ne součást INVALID_INPUT:
                            //      souhlas je právní artefakt (SPEC §16) a UI
                            //      má podbarvit checkbox, ne pole formuláře
  | "SLOT_TAKEN"            // 409, MUSÍ vracet alternatives
  | "SLOT_INVALID"          // 409, slot neexistuje v dostupnosti
  | "RATE_LIMITED"          // 429
  | "INVALID_PHONE"         // 400
  | "CLIENT_BLOCKED"        // 403
  | "SERVICE_INACTIVE"      // 409
  | "BARBER_INACTIVE"       // 409
  | "LEAD_TIME_VIOLATION"   // 409
  | "HORIZON_VIOLATION"     // 409
  | "TENANT_SUSPENDED"      // 404 (neprozrazuj, že tenant existuje)
  | "BOOKING_IN_PROGRESS"   // 409, idempotency claim drží jiný request
  | "CANCEL_DEADLINE_PASSED"
  | "RESCHEDULE_DISABLED"
  | "NOT_FOUND"             // 404, generické; NEROZLIŠITELNÉ od "existuje,
                            //      ale patří jinému tenantovi"
  | "INVALID_TRANSITION";

export type BookingResult =
  | { ok: true; appointment: AppointmentDto }
  | { ok: false; code: BookingErrorCode; message: string; alternatives?: DaySlot[] };
```

**Nikdy nevracej surovou Prisma/Postgres chybu klientovi.** `23P01` se mapuje na `SLOT_TAKEN`, nic jiného neprosákne.

### 2.2 Nové modely

```prisma
model IdempotencyRecord {
  id            String   @id @default(cuid())
  tenantId      String
  key           String                    // UUID z klienta
  status        IdempotencyStatus @default(IN_PROGRESS)
  appointmentId String?
  createdAt     DateTime @default(now())
  expiresAt     DateTime                  // createdAt + 24 h

  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@unique([tenantId, key])
  @@index([expiresAt])
}

enum IdempotencyStatus { IN_PROGRESS COMPLETED }
```

`Appointment` doplň o:
```prisma
  rescheduledFromId String?   // odkaz na původní rezervaci
  rescheduledFrom   Appointment?  @relation("Reschedule", fields: [rescheduledFromId], references: [id])
  rescheduledTo     Appointment[] @relation("Reschedule")
```

Migrace samostatná, název `add_idempotency_and_reschedule_link`.

### 2.4 Autorizovaná změna nad rámec výše

`NotificationLog.recipient` změň na **nullable** (`String?`).

Důvod: `clientEmail` je volitelný, ale notifikační řádky se zapisovat musí — viz §3 krok 15. Bez tohoto je model nekonzistentní se scope v1.

**Žádné jiné změny schématu ve Fázi 3 nedělej.**

### 2.3 Stavový automat — čistá funkce

```ts
// transitions.ts
export type Actor = "CLIENT" | "STAFF" | "SYSTEM";

export function canTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actor: Actor
): boolean;
```

Povolené přechody — **9 řádků tabulky = 11 povolených trojic `from/to/actor`** (dva řádky mají po dvou aktérech). Cokoliv jiného = `INVALID_TRANSITION`:

| Z | Do | Kdo |
|---|---|---|
| `PENDING_DEPOSIT` | `CONFIRMED` | SYSTEM |
| `PENDING_DEPOSIT` | `CANCELLED_BY_SALON` | STAFF, SYSTEM |
| `CONFIRMED` | `ARRIVED` | STAFF |
| `CONFIRMED` | `NO_SHOW` | STAFF |
| `CONFIRMED` | `CANCELLED_BY_CLIENT` | CLIENT, STAFF |
| `CONFIRMED` | `CANCELLED_BY_SALON` | STAFF |
| `CONFIRMED` | `COMPLETED` | STAFF |
| `ARRIVED` | `COMPLETED` | STAFF |
| `ARRIVED` | `NO_SHOW` | STAFF |

**Terminální stavy** (`COMPLETED`, `NO_SHOW`, oba `CANCELLED_*`) nemají žádný odchozí přechod. Ani pro STAFF. Když se personál splete, vytvoří novou rezervaci — historie se nepřepisuje.

`CLIENT` smí **jediný** přechod: `CONFIRMED → CANCELLED_BY_CLIENT`. Nic jiného.

---

## 3. `createBooking` — TRANSAKČNÍ TOK

Pořadí je závazné. Každý krok je před dalším, protože ten další je dražší nebo nevratný.

```
VSTUP (Zod): barberId, serviceId, startsAtIso, clientName, clientPhone,
             clientEmail?, clientNote?, idempotencyKey (UUID),
             consentAcknowledged (musí být true), source (WEB|ADMIN)

── MIMO TRANSAKCI ──────────────────────────────────────────

1. Zod parse → při selhání INVALID_INPUT (400).
   consentAcknowledged !== true → CONSENT_REQUIRED (400).

2. Tenant z kontextu. status SUSPENDED → TENANT_SUSPENDED (404).

3. Rate limit podle IP (nejlevnější, žádný parsing):
   10 requestů / IP / minuta → RATE_LIMITED. IP ukládej jen jako hash.

   VE FÁZI 3 postav POUZE interface + in-memory implementaci.
   Žádný Redis balíček neinstaluj — ve Fázi 3 neexistuje veřejná API routa,
   kterou by bylo co chránit (route handlery jsou Fáze 4).
   Volba pro Fázi 4 je už rozhodnutá: @upstash/ratelimit + @upstash/redis,
   protože komunikují přes HTTP a nemají problém s connection poolingem
   v serverless prostředí (na rozdíl od ioredis). In-memory implementace
   NENÍ produkční fallback — na Vercelu nefunguje napříč instancemi.

4. Normalizuj telefon na E.164 (libphonenumber-js, region CZ).
   Neplatný → INVALID_PHONE.

5. Rate limit podle telefonu:
   COUNT(Appointment) WHERE phoneE164 = X AND createdAt > now-24h
   AND status NOT IN (CANCELLED_BY_CLIENT)   -- zrušené se nepočítají
   >= 3 → RATE_LIMITED.
   POČÍTEJ Z DB, ne z Redisu — musí to přežít restart i flush.

6. Idempotency CLAIM (§4). Vrátí:
   - CLAIMED        → pokračuj
   - ALREADY_DONE   → vrať uloženou rezervaci, KONEC (ok: true)
   - IN_PROGRESS    → BOOKING_IN_PROGRESS (409)

7. Načti službu, ServiceBarber, barbera. Neaktivní → SERVICE_INACTIVE /
   BARBER_INACTIVE. Odvoď EFEKTIVNÍ délku a cenu (per-barber override).
   Klientská cena a délka se IGNORUJÍ — nikdy se z requestu nečtou.

8. Politika: startsAt < now + minLeadTimeMinutes → LEAD_TIME_VIOLATION.
   startsAt > now + maxAdvanceDays → HORIZON_VIOLATION.

9. Ověř slot přes resolveAvailability (obrana proti zastaralému UI
   a proti přímému volání API). Slot chybí → SLOT_INVALID + alternatives.

── V TRANSAKCI (READ COMMITTED, NE SERIALIZABLE) ───────────

10. SET LOCAL app.tenant_id = '<tenantId>'   ← PRVNÍ statement, jinak RLS
                                                zablokuje vše ostatní

11. Upsert Client podle (tenantId, phoneE164).
    Existující a isBlocked → CLIENT_BLOCKED (rollback).
    Jméno u existujícího klienta NEPŘEPISUJ automaticky — klient si mohl
    překlepnout; personál to opraví v adminu.

12. Spočítej:
      endsAt       = startsAt + effectiveDurationMinutes
      blockedUntil = endsAt + service.bufferMinutes
    Buffer se bere VŽDY ze Service, nikdy z ServiceBarber.

13. INSERT Appointment se snapshoty:
      serviceNameSnapshot, durationMinutes, priceCzk
      status = CONFIRMED, publicToken = nanoid(32)

14. INSERT AuditLog (actorType CLIENT nebo USER, action "appointment.created")

15. INSERT NotificationLog řádky, VŽDY všechny tři, JEDNÍM createMany
    (ne tři samostatné inserty):
      booking_confirmed  → scheduledFor = now
      reminder_24h       → startsAt − 24 h
      reminder_2h        → startsAt −  2 h

    PŘIPOMÍNKA V MINULOSTI (rezervace na dnes za hodinu): řádek vytvoř
    se status = SKIPPED a errorMessage = "SCHEDULE_IN_PAST".
    Nevynechávej ho — vždy existují tři dohledatelné řádky.

    KLIENT BEZ E-MAILU: řádky vytvoř, ale se status = SKIPPED,
    recipient = null a errorMessage = "NO_RECIPIENT".
    NEVYNECHÁVEJ je. Rozdíl je provozní: prázdno nutí podporu hádat,
    zatímco SKIPPED řádek říká "nešlo odeslat, klient nemá e-mail".
    Unique constraint (appointmentId, template) tím zůstane funkční
    pro Fázi 5.

    PUBLICTOKEN VRACEJ VŽDY, i klientovi bez e-mailu. Ten, kdo rezervaci
    právě vytvořil, na něj má nárok — klient s e-mailem ho dostane mailem,
    takže vrácením v response nevzniká žádné nové riziko. Potvrzovací
    obrazovka ve Fázi 4 pak klientovi bez e-mailu ukáže kopírovatelný
    odkaz na správu rezervace. Tím se z "bez e-mailu nejde nic" stane
    "bez e-mailu si odkaz ulož sám".

    NEODESÍLEJ NIC. Odesílání je Fáze 5. Tady se jen zapisuje fronta.

16. Idempotency COMPLETE (status COMPLETED, appointmentId)

17. Zaregistruj invalidaci do queue (§5) — NEFLUSHUJ uvnitř transakce.

── PO COMMITU ──────────────────────────────────────────────

18. Flush invalidační queue (§5).
19. Vrať ok: true.

── PŘI CHYBĚ ───────────────────────────────────────────────

Postgres 23P01 (exclusion violation) → SLOT_TAKEN + alternatives (§6).
Business chyba → rollback + idempotency RELEASE (§4).
Neznámá chyba → rollback, idempotency RELEASE, log, generická 500.
```

### 3.1 Proč READ COMMITTED a ne SERIALIZABLE

EXCLUDE constraint řeší kolizi na úrovni indexu, nikoliv na úrovni izolace transakcí. `SERIALIZABLE` by přidal serializační selhání a nutnost retry logiky, a nic by nezískal. **Nepoužívej ho.** Kdyby ti přišlo, že ho potřebuješ, znamená to, že se nespoléháš na constraint — a to je chyba jinde.

### 3.2 Deadlock (40P01) — jeden ohraničený retry

Dvě dokonale současné kontroly GiST exclusion constraintu mohou skončit deadlockem: každá transakce vloží svůj index entry, pak každá při kontrole narazí na entry té druhé a čeká na ni. Postgres cyklus detekuje a jednu z nich zabije s `40P01`.

**Nemapuj `40P01` na `SLOT_TAKEN`.** Deadlock může vzniknout i z cyklu na `Client` upsertu, a blanket mapování by zamaskovalo skutečné bugy.

**Místo toho jeden ohraničený retry:**

```
catch 40P01:
  attempt === 1 → wait jitter(20–50 ms), re-entry v KROKU 10 (transakce)
                  NE v kroku 6 — idempotency claim už držíš, nezabírej ho znovu
  attempt === 2 → propaguj jako 500 a zaloguj s plným kontextem
```

Na retry se stane jedno ze dvou a obojí je správné: slot skutečně padl → dostaneš `23P01` → `SLOT_TAKEN` se správnou zprávou; nebo šlo o cyklus na `Client` řádku → rezervace projde.

**Veď počítadlo/metriku výskytů `40P01`.** Ojedinělý je normální, častý znamená problém v pořadí operací.

**Toto NEPORUŠUJE §9.3.** Zákaz retry logiky míří na retry loop jako *náhradu* constraintu (typicky se `SERIALIZABLE`). Jeden retry na deadlock je jiná věc a je to standardní praxe.

**Proč je pořadí operací v §3 fixní:** `Client` upsert vždy PŘED `Appointment` insertem, ve všech cestách. Kdyby jedna cesta dělala opačné pořadí, vznikl by mezi nimi cyklus a deadlocky by přestaly být ojedinělé.

---

## 4. IDEMPOTENCE

Klient generuje `idempotencyKey` (UUID v4) **při otevření wizardu**, ne při kliknutí na Potvrdit. Jeden klíč = jeden pokus o jednu rezervaci.

```ts
claimIdempotency(tenantId, key):
  try INSERT IdempotencyRecord (status IN_PROGRESS, expiresAt now+24h)
  → "CLAIMED"
  catch unique violation:
    read record
    status COMPLETED   → { result: "ALREADY_DONE", appointmentId }
    status IN_PROGRESS → { result: "IN_PROGRESS" }

completeIdempotency(tenantId, key, appointmentId)  // status → COMPLETED

releaseIdempotency(tenantId, key)                  // DELETE
```

**`releaseIdempotency` při business chybě je povinný.** Když klient dostane `SLOT_TAKEN` a vybere si jiný čas, pošle **stejný klíč** (wizard se nerestartoval) — a bez release by mu druhý pokus vrátil `BOOKING_IN_PROGRESS` a uvázl by. Tohle je nejčastější chyba v implementacích idempotence a projeví se jako „nejde mi rezervovat" bez jakékoliv chyby v logu.

`BOOKING_IN_PROGRESS` na klientovi: čekej 1 s a zkus jednou znovu, pak ukaž chybu. Neopakuj v cyklu.

Cleanup cron `purge-idempotency` (denně): `DELETE WHERE expiresAt < now`.

---

## 5. INVALIDACE CACHE — architektonický požadavek

Ruční `revalidateTag` v jednotlivých akcích je **zakázaný**. Jedna zapomenutá cesta = systém nabízí obsazený slot, a protože čistý engine o cache neví, žádný unit test to nezachytí.

### 5.1 Dvoufázově: queue během transakce, flush po commitu

```ts
// invalidation.ts
// AsyncLocalStorage<Set<string>> — tagy nasbírané v aktuálním requestu
export function enqueueInvalidation(tenantId: string, barberId?: string): void;
export async function flushInvalidations(): Promise<void>;
```

**Proč ne invalidovat hned:** kdybys invalidoval uvnitř transakce, konkurenční čtení může mezi invalidací a commitem znovu naplnit cache **starými** daty — a ta pak platí dalších 30 s. Invalidace patří striktně za commit.

Transakční wrapper (`withTenantTransaction`) flushne queue automaticky po úspěšném commitu a **zahodí** ji při rollbacku.

### 5.2 Prisma extension — aby se to nedalo zapomenout

```ts
// prismaCacheExtension.ts
// $extends({ query: { <model>: { $allOperations } } })
// pro modely: Appointment, WorkingHours, ScheduleException,
//             Service, ServiceBarber, Barber
// pro operace: create, createMany, update, updateMany, upsert,
//              delete, deleteMany
```

Po úspěšném `query()` odvoď zasažený `tenantId` (+ `barberId`, když ho znáš z argumentů nebo výsledku) a zavolej `enqueueInvalidation`.

**Když granularitu neznáš** (typicky `updateMany` / `deleteMany` bez `barberId` ve `where`) → invaliduj **celý tenant tag**. Pesimisticky, ale správně. Nikdy nehádej barbera.

**Mimo request kontext** (cron, seed, skripty) `revalidateTag` volat nelze. `flushInvalidations` to musí detekovat, no-opnout a zalogovat na debug úrovni — **nikdy nespadnout**. Cron joby jinak začnou selhávat z důvodu, který v jejich kódu nikdo neuvidí.

**INVARIANT — 30s TTL je záměrná pojistka, ne náhoda.** Jakýkoliv zápis mimo request kontext se sám vyléčí do 30 sekund, protože cache vyprší. To je jediný důvod, proč se smí no-opnout invalidace, a proto **TTL nesmí přesáhnout 60 s** bez revize této úvahy. Ve v1 navíc žádný cron dostupnost nemění (`mark-no-shows` status nemění, jen zakládá upozornění v adminu). Každý budoucí cron, který zapisuje do `Appointment`, `WorkingHours`, `ScheduleException`, `Service`, `ServiceBarber` nebo `Barber`, musí buď běžet v request-like kontextu, nebo v komentáři výslovně akceptovat ≤ TTL zpoždění.

---

## 6. ALTERNATIVY PŘI `SLOT_TAKEN`

Chyba bez alternativy je v rezervačním flow smrt konverze. Klient je rozhodnutý, dostal „obsazeno" a odchází.

```ts
findAlternatives(tenantId, serviceId, barberId, desiredStart, count = 3): DaySlot[]
```

- **Stejný barber přednostně.** Klient přišel kvůli němu.
- Setřiď podle `|slot.start − desiredStart|`, vezmi 3 nejbližší v rozsahu ±7 dní.
- Když stejný barber nemá nic do 7 dní, doplň do 3 slotů od jiných barberů a **označ je** `isDifferentBarber: true`, ať to UI umí odlišit.
- Vrací se i u `SLOT_INVALID`, ne jen u `SLOT_TAKEN`.

---

## 7. ZRUŠENÍ A PŘESUN

### 7.1 `cancelBooking(publicToken | appointmentId, actor, reason?)`

```
1. Načti rezervaci. Neexistuje → 404 (generické, neprozrazuj nic).
2. canTransition(status, CANCELLED_BY_*, actor) → false → INVALID_TRANSITION.
3. Actor CLIENT: tenant.allowClientCancel === false → 403
   now >= startsAt − cancelDeadlineHours → CANCEL_DEADLINE_PASSED
   (UI pak MUSÍ ukázat telefon na salon, ne mrtvé tlačítko)
4. Transakce: UPDATE status, cancelledAt, cancelReason
              INSERT AuditLog
              INSERT NotificationLog (booking_cancelled_*, QUEUED)
              enqueueInvalidation
5. Po commitu: flush + onSlotFreed(...)   ← hook, ve v1 no-op
```

Zrušená rezervace **vypadne z EXCLUDE constraintu automaticky**, protože jeho `WHERE` klauzule cancelled stavy neobsahuje. Nemaž řádek, nikdy.

### 7.2 `rescheduleBooking(publicToken, newBarberId, newStartsAt, actor)`

Jedna transakce, **v tomto pořadí**:

```
1. Validace jako u cancel (deadline: rescheduleDeadlineHours,
   allowClientReschedule).
2. TRANSAKCE:
   a) UPDATE staré rezervace na CANCELLED_BY_CLIENT / _BY_SALON
      ← MUSÍ být PŘED insertem, jinak si nová rezervace koliduje se starou
        na EXCLUDE constraintu při posunu o méně než délku služby
   b) ověř dostupnost nového slotu (uvnitř transakce)
   c) INSERT nové rezervace: stejný clientId,
      **ZACHOVEJ priceCzk, durationMinutes a serviceNameSnapshot
        z PŮVODNÍ rezervace**, rescheduledFromId = staré ID

      POZOR — toto je oprava původního zadání, které říkalo brát
      AKTUÁLNÍ snapshot. Bylo to špatně: přesun je posun existující
      dohody v čase, ne její renegociace. Kdyby se snapshot bral znovu,
      posunutí termínu o 15 minut po včerejším zdražení ceníku tiše
      zvedne klientovi cenu, na které se dohodl.
      Zachování délky je navíc konzervativnější vůči rozvrhu — blok se
      nezkrátí pod jiného barbera s kratším override.
      Když salon chce jinou cenu, ZRUŠÍ a vytvoří novou rezervaci.
      To je explicitní akce, ne vedlejší efekt drag&dropu.
   d) AuditLog s oběma ID
   e) NotificationLog: booking_rescheduled
   f) enqueueInvalidation pro OBA barbery (starého i nového)
3. Po commitu: flush + onSlotFreed(starý slot)
```

Přesun **nemá vlastní idempotency klíč** — je identifikovaný `publicTokenem`, a ten je jednorázový v tom smyslu, že po přesunu ukazuje na zrušenou rezervaci. Nová rezervace má nový token; ten musí odejít v `booking_rescheduled` notifikaci, jinak klient ztratí přístup ke své rezervaci. **Tohle si otestuj.**

---

## 8. TESTY

### 8.1 `transitions.test.ts` — čisté

- Všech **11 povolených trojic** `from/to/actor` projde (9 řádků tabulky, dva se dvěma aktéry)
- Všechny terminální stavy odmítnou jakýkoliv odchozí přechod (parametrizovaně, ne 4 ručně psané testy)
- `CLIENT` neprojde nikde kromě `CONFIRMED → CANCELLED_BY_CLIENT` (parametrizovaně přes celou matici)

### 8.2 `phone.test.ts`

`777123456`, `+420777123456`, `00420 777 123 456`, `777 123 456`, `+420 777-123-456` → všechny na `+420777123456`.
Neplatné: `12345`, `abc`, `+999777123456`, prázdný string, `+420777123` → `INVALID_PHONE`.

### 8.3 `race.test.ts` — **nejdůležitější test této fáze**

Naivní test s `Promise.all` nad jedním Prisma klientem se může serializovat a **projde i na rozbité implementaci.** Potřebuješ dvě nezávislá spojení. Napiš oba testy:

**Test A — deterministický, dokazuje semantiku constraintu:**
```
clientA: BEGIN; SET LOCAL app.tenant_id; INSERT appointment;   (NECOMMITUJ)
clientB: INSERT stejný slot   → musí BLOKOVAT (gist exclusion čeká)
         obal to timeoutem 5 s; když neblokuje, test FAIL
clientA: COMMIT
clientB: → musí selhat s 23P01
```

**Test B — skutečný souběh, 20 iterací:**
```
for (i = 0; i < 20; i++) {
  dva NEZÁVISLÍ Prisma klienti (vlastní connection),
  Promise.all([createBooking(slot), createBooking(slot)])
  → přesně 1× ok:true, přesně 1× code:"SLOT_TAKEN"
  → v DB přesně 1 appointment se statusem CONFIRMED pro ten slot
  cleanup mezi iteracemi
}
```
Assert na **oba** výsledky, ne jen na počet řádků v DB. A assert, že prohrávající dostal `SLOT_TAKEN`, ne 500 — mapování `23P01` je součást testu.

**Test C — sousedící sloty se neblokují:** paralelně 10:00–10:45 a 10:45–11:30 (buffer 0) → **oba uspějí**. Chytá příliš agresivní constraint nebo `[]` místo `[)`.

**Test D — buffer blokuje:** služba 45 + buffer 10, rezervace 10:00. Paralelní pokus o 10:45 → `SLOT_TAKEN` (blockedUntil je 10:55).

### 8.4 `idempotency.test.ts`

- Dvojí submit se stejným klíčem sekvenčně → jedna rezervace, druhá odpověď identická s první
- Dvojí submit paralelně → jedna `ok:true`, jedna `BOOKING_IN_PROGRESS`
- **`SLOT_TAKEN` → release → stejný klíč s jiným časem uspěje** (regrese na uváznutí z §4)
- Klíč po 24 h vyčištěný cronem
- Stejný klíč u dvou různých tenantů → dvě nezávislé rezervace (klíč je scoped)

### 8.4b `noEmail.test.ts`

- Rezervace bez `clientEmail` **uspěje** a **vrátí `publicToken`**
- Zrušení přes tento token funguje (dokazuje, že self-service není ztracená)
- Vytvoří se 3 `NotificationLog` řádky se `status = SKIPPED`, `recipient = null`, `errorMessage = "NO_RECIPIENT"`
- Rezervace **s** e-mailem vytvoří tytéž 3 řádky se `status = QUEUED` a vyplněným `recipient`
- Rezervace na termín za 90 minut → `reminder_2h` má `status = SKIPPED`, `errorMessage = "SCHEDULE_IN_PAST"`, ale řádek existuje
- `consentAcknowledged: false` → `CONSENT_REQUIRED`, **žádná** rezervace v DB
- Neplatný vstup (chybí `serviceId`) → `INVALID_INPUT`, ne 500

### 8.4c Shoda dvou loaderů pracovní doby

Pětiúrovňová kaskáda priority MUSÍ být jedna čistá funkce, kterou volají oba loadery (cached mimo transakci i tx-bound). Duplikovaný smí být jen I/O, nikdy logika.

- Pro 5 kombinací výjimek z `docs/PHASE-2.md` R1: tx-bound loader a cached loader vyprodukují **identická** pracovní okna
- Test musí selhat, kdyby někdo změnil prioritu jen na jednom místě

### 8.5 `cancelReschedule.test.ts`

- Zrušení uvolní slot v `resolveAvailability`
- Zrušení po deadlinu → `CANCEL_DEADLINE_PASSED`, actor STAFF ho ale projde
- Přesun o 15 minut (kratší než délka služby) **uspěje** — dokazuje pořadí UPDATE-před-INSERT
- Přesun zachová `clientId` a nastaví `rescheduledFromId`
- **Přesun po změně ceníku zachová původní `priceCzk` a `durationMinutes`** — zdraž službu mezi rezervací a přesunem, nová rezervace musí mít starou cenu
- Přesun vygeneruje **nový** `publicToken` a starý přestane fungovat
- Přesun na obsazený slot → `SLOT_TAKEN` a **původní rezervace zůstane aktivní** (rollback)
- `onSlotFreed` byl zavolán (spy) při zrušení i přesunu

### 8.6 `invalidation.test.ts`

- Po `createBooking` `resolveAvailability` daný slot **už nevrací** (bez čekání 30 s)
- Po zrušení ho **vrací znovu**
- Rollback transakce **neinvaliduje** (spy na `revalidateTag`)
- Změna `WorkingHours` invaliduje
- `updateMany` bez `barberId` invaliduje celý tenant tag
- Volání mimo request kontext (simuluj cron) **nespadne**, jen zaloguje

### 8.7 Izolace

- Rezervace tenanta B neblokuje slot tenanta A ve stejném čase
- `publicToken` tenanta A není použitelný pod tenantem B (zrušení přes cizí token → 404)

---

## 9. ZAKÁZÁNO

1. **Mazání rezervací.** Zrušení je změna statusu. `DELETE` na `Appointment` neexistuje.
2. **Ruční `revalidateTag`** v akcích a service funkcích. Jen přes queue + extension.
3. **`SERIALIZABLE`** izolace a retry loop jako náhrada constraintu. Výjimka: jeden ohraničený retry na `40P01` podle §3.2 — ten je povinný, ne zakázaný.
4. **Odesílání notifikací.** Zapisuješ řádky do `NotificationLog`, nic víc. Resend nekonfiguruj.
5. **Jakákoliv waitlist logika** nad rámec no-op `onSlotFreed`.
6. **Čtení ceny, délky nebo bufferu z requestu.**
7. **Vypnutí nebo obejití EXCLUDE constraintu**, ani v testech, ani v cleanupu.
8. **`$queryRaw`** kdekoliv v `src/server/booking/` (obchází tenant extension). Výjimka: `SET LOCAL app.tenant_id` — to raw být musí.
9. **Jakékoliv UI, komponenta, API routa.** Testy jsou v Vitestu, ne v prohlížeči.
10. **Přepisování jména existujícího klienta** při nové rezervaci.

---

## 10. DELIVERABLES

- [ ] Soubory z §1
- [ ] Migrace `add_idempotency_and_reschedule_link`
- [ ] Všechny testy z §8 zelené — **`race.test.ts` spusť 3× po sobě**, musí být stabilní
- [ ] `pnpm typecheck && pnpm lint && pnpm test` čisté
- [ ] `docs/DECISIONS.md` doplněný
- [ ] `src/server/booking/README.md`: pořadí kroků `createBooking` a proč je v tomto pořadí

## 11. CHECKPOINT REPORT

```
FÁZE 3 — HOTOVO

Testy:          X/Y zelených (celý projekt X/Y)
race.test.ts:   3/3 běhy stabilní
DB dotazy:      N pro jeden createBooking
Nejdelší tx:    N ms

Rozhodnutí mimo specifikaci:
  1. ...

Nalezené chyby ve specifikaci:
  1. ...

Co mě znepokojuje:
  1. ...
```

Poslední dvě sekce nevyplňuj „nic". V předchozích dvou fázích jsi v zadání našel šest chyb, z toho dvě vážné. Tahle specifikace na tom nebude lépe.
