# CANONICAL

Version: 2026-07-24

# BUILD FÁZE 2 — AVAILABILITY ENGINE

> Navazuje na `barber-saas-prompt.md` (§7). Ten dokument je nadřazený — když si tyto dva odporují, platí tento pro fázi 2 a řekni mi to nahlas.
>
> **Toto je nejdůležitější fáze projektu.** Availability engine je jediný modul, na kterém stojí celý produkt. Když bude špatný, projeví se to jako dvojité rezervace, zmizelé termíny a chybné slotování přes změnu času — tedy bugy, které se ladí v produkci na živých klientech.
>
> **Rozsah je záměrně brutálně úzký. Žádné UI. Žádné API routy. Žádný admin. Žádná změna schématu.** Píšeš jednu čistou funkci, jeden resolver a 15 testů. Nic víc.

---

## 0. PREREQUISITES — ověř, než začneš

Zkontroluj, že z Fáze 1 existuje. Když cokoliv chybí, **zastav a nahlas to, nedoplňuj to sám**:

- [ ] Prisma modely: `Tenant`, `Barber`, `Service`, `ServiceBarber`, `WorkingHours`, `ScheduleException`, `Appointment`
- [ ] `Appointment.blockedUntil` existuje a je `Timestamptz(3)`
- [ ] EXCLUDE constraint `appointment_no_overlap` je v migraci a funguje (zkus ručně vložit kolizi — musí to selhat s `23P01`)
- [ ] Prisma Client Extension pro tenant scoping funguje a hodí výjimku bez tenant kontextu
- [ ] Seed data z přílohy nadřazeného dokumentu jsou nasazená
- [ ] Vitest běží, `pnpm test` projde (i kdyby s nulou testů)

**Vybraná time knihovna:** rozhodni mezi Luxon a date-fns-tz **teď**, zapiš do `docs/DECISIONS.md` a nemíchej je. Doporučení: **Luxon** — `DateTime.fromObject({ ... }, { zone })` je pro tuhle práci čitelnější a `Interval` má hotové operace.

---

## 1. CO PŘESNĚ STAVÍŠ

```
src/lib/availability/
  types.ts          typy, žádná logika
  compute.ts        ČISTÁ funkce — žádné I/O, žádná DB, žádný new Date()
  resolve.ts        načtení dat z DB + volání compute + cache
  fixtures.ts       builder pro testy (jen pro test prostředí)
  compute.test.ts   15 testů z §4
  resolve.test.ts   4 integrační testy z §5
```

**Hranice odpovědnosti:**
- `compute.ts` neví, co je Prisma, tenant ani barber. Dostane intervaly a čísla, vrátí intervaly.
- `resolve.ts` neví, jak se počítají sloty. Načte data, převede časy, zavolá `compute`, cachuje.

Tuhle hranici nerozmazávej. Je to jediný důvod, proč bude engine testovatelný a proč do něj ve v2 půjde přidat externí kalendář bez refaktoru.

---

## 2. TYPY (závazné, jména neměň)

```ts
// types.ts

/** Vždy UTC instant. Nikdy lokální čas, nikdy naivní datum. */
export type Interval = { start: Date; end: Date };

export type ComputeSlotsParams = {
  /** Pracovní okna barbera pro daný den, už resolvovaná na UTC. Mohou být 2+ (dělená směna). */
  workIntervals: Interval[];
  /**
   * Obsazené intervaly. VŠECHNY zdroje dohromady — engine nesmí vědět, odkud pocházejí.
   * Ve v1 jen rezervace (startsAt → blockedUntil).
   * Ve v2 se přidají externí kalendářové události. Tento typ se NESMÍ změnit.
   */
  busyIntervals: Interval[];
  serviceDurationMinutes: number;
  serviceBufferMinutes: number;
  granularityMinutes: number;
  /** now + tenant.minLeadTimeMinutes. Slot nesmí začít dřív. */
  earliestStart: Date;
  /** Konec horizontu (now + maxAdvanceDays). Slot nesmí začít později. */
  latestStart: Date;
  /**
   * Referenční bod (anchor) pro zarovnání mřížky. Povinné.
   * Mřížka = gridOrigin + k * granularityMinutes, k = 0,1,2,...
   *
   * DEFINICE: gridOrigin NENÍ UTC instant lokální půlnoci. Je to
   * "virtuální půlnoc" ukotvená k offsetu platnému během pracovní doby:
   *
   *   gridOrigin = utcInstantOfFirstWorkIntervalStart
   *              - (localMinutesOfFirstWorkIntervalStart * 60_000)
   *
   * PROČ NE lokální půlnoc: compute.ts nesmí znát timezone. Kdyby byl
   * anchor skutečná lokální půlnoc, pak v den přechodu DST leží přechod
   * MEZI anchorem a otevřením, takže UTC aritmetika se rozejde s hodinami
   * na zdi o délku posunu (v Europe/Prague 60 min). Při granularitě, která
   * dělí 60 (5/10/15/20/30), to projde nepovšimnuto — mřížka pořád padá
   * na :00/:15/:30/:45. Při granularitě 45 by první slot vyšel na 09:15
   * místo 09:00. Ukotvení k otevírací době tuto celou třídu chyb ruší.
   *
   * ZBÝVAJÍCÍ INVARIANT (tentokrát pravdivý): přechod DST nesmí nastat
   * UVNITŘ pracovní doby. Resolver to MUSÍ ověřovat porovnáním UTC offsetu
   * zóny na začátku a na konci každého workIntervalu — ne odhadem podle
   * hodiny otevření. Při rozdílu hlasitě zaloguj (nesetávej, viz §3.3).
   */
  gridOrigin: Date;
  /**
   * Smí buffer přesáhnout konec pracovní doby? Default false.
   * POZOR: ve v1 to NENÍ tenant-level nastavení. resolveAvailability
   * předává vždy false. Pole existuje proto, aby byl engine kompletní
   * a testovatelný (test 4b). Nepřidávej kvůli tomu nic do schématu.
   */
  allowBufferOverflow?: boolean;
};

/** Vrácený slot obsahuje délku SLUŽBY, ne bufferu. Buffer je interní věc. */
export function computeSlots(params: ComputeSlotsParams): Interval[];
```

```ts
// resolve.ts
export type ResolveAvailabilityParams = {
  tenantId: string;
  serviceId: string;
  /** Prázdné pole = všichni aktivní barbeři, kteří umí službu. */
  barberIds?: string[];
  /** Lokální data tenanta ve formátu YYYY-MM-DD. */
  fromDate: string;
  toDate: string;
  /** Injektované "teď". NIKDY nevolej new Date() uvnitř. */
  now: Date;
};

export type AvailabilityResult = {
  /** Klíč = YYYY-MM-DD v lokálním čase tenanta. */
  days: Record<string, DaySlot[]>;
  /** Pro UI: nejbližší volný slot napříč rozsahem, nebo null. */
  nearestSlot: DaySlot | null;
};

export type DaySlot = {
  barberId: string;
  startsAt: Date;   // UTC
  endsAt: Date;     // UTC, start + efektivní délka služby
  durationMinutes: number;  // efektivní (po per-barber override)
  priceCzk: number;         // efektivní (po per-barber override)
};

export async function resolveAvailability(
  params: ResolveAvailabilityParams
): Promise<AvailabilityResult>;
```

---

## 3. ALGORITMY

### 3.1 `computeSlots` — krok za krokem

```
1. Normalizuj busyIntervals:
   - zahoď intervaly s end <= start (defenzivně)
   - setřiď podle start
   - slouč překrývající se A NAVAZUJÍCÍ (end == start → slouč, jinak vznikne falešná díra)

2. Pro každý workInterval:
   a) odečti sloučené busy intervaly → seznam volných úseků (free gaps)
   b) pro každý free gap:
      - urči první kandidátní start:
          zarovnej gap.start NAHORU na nejbližší bod mřížky, kde mřížka je
          definovaná jako gridOrigin + k * granularityMinutes (k = 0,1,2,...)

          const k = Math.ceil((gap.start - gridOrigin) / granularityMs);
          let start = new Date(gridOrigin.getTime() + k * granularityMs);

          NIKDY nezarovnávej od gap.start, od epochy, ani od workInterval.start
      - iteruj start += granularityMinutes, dokud:
          start + duration + buffer <= gap.end
          (při allowBufferOverflow: start + duration <= gap.end
           A ZÁROVEŇ gap je poslední v celém dni)
      - přidej slot { start, end: start + duration }

3. Filtruj: start >= earliestStart && start <= latestStart

4. Setřiď podle start, dedupuj podle start.getTime()
```

**Proč zarovnání od půlnoci lokálního dne:** kdyby ses zarovnával od `gap.start`, po zrušení rezervace v 10:07 by ti vznikly sloty 10:07, 10:22, 10:37 — a klient by viděl jinou mřížku než včera. Mřížka musí být stabilní a nezávislá na tom, co se ten den děje.

**Proč slučovat i navazující intervaly:** dvě rezervace 10:00–10:45 a 10:45–11:30 jsou jeden blok. Bez sloučení vznikne prázdný free gap nulové délky a v lepším případě zbytečná iterace, v horším off-by-one.

### 3.2 Práce s časem — jediný povolený postup

Veškerý převod „lokální čas tenanta → UTC" jde **výhradně** přes IANA zónu:

```ts
// SPRÁVNĚ
const local = DateTime.fromObject(
  { year: 2026, month: 3, day: 29, hour: 9, minute: 0 },
  { zone: tenant.timezone }
);
const utc = local.toUTC().toJSDate();

// ŠPATNĚ — jakákoliv z těchto variant je důvod k zamítnutí
new Date(2026, 2, 29, 9, 0)                    // server TZ
new Date("2026-03-29T09:00:00")                // naivní parsing
new Date(baseUtc.getTime() + 9 * 3600 * 1000)  // fixní offset
startOfDay(d)                                   // bez zóny
```

`WorkingHours.startMinute` / `endMinute` jsou minuty od půlnoci **lokálního** dne. Převod:

```ts
function localMinutesToUtc(dateISO: string, minutes: number, zone: string): Date {
  return DateTime.fromISO(dateISO, { zone })
    .startOf("day")
    .plus({ minutes })
    .toUTC()
    .toJSDate();
}
```

`startOf("day")` v Luxonu s zónou je korektní i v den změny času. Ruční `+ minutes * 60000` nad UTC timestampem **není**.

### 3.3 `resolveAvailability` — kroky

```
1. Načti tenanta: timezone, slotGranularityMinutes, minLeadTimeMinutes,
   maxAdvanceDays.
   allowBufferOverflow NEČTI Z TENANTA — pole ve schématu není a nepřidávej ho.
   Předávej do computeSlots konstantu false s komentářem
   // TODO(v6): make configurable per tenant
   Neexistuje / SUSPENDED → hoď TenantNotAvailableError.

2. Načti službu + ServiceBarber pro relevantní barbery přes Prisma `include`.
   POZOR: `include` bez preview `relationJoins` vygeneruje víc SELECTů než
   jeden. To je v pořádku a zamýšlené — viz rozpočet na výkon níž.
   Neoptimalizuj to raw SQL.
   Urči barberIds: zadané ∩ (aktivní barbeři, kteří službu umí).
   Prázdný průnik → vrať prázdný výsledek, ne chybu.
   Efektivní délka/cena = ServiceBarber.durationMinutes ?? Service.durationMinutes.
   Buffer se z ServiceBarber NEODVOZUJE — vždy Service.bufferMinutes.

3. Ohranič rozsah:
   effectiveFrom = max(fromDate, lokální dnešní den)
   effectiveTo   = min(toDate, dnes + maxAdvanceDays)
   effectiveFrom > effectiveTo → prázdný výsledek.

4. Načti VŠECHNO třemi dotazy, ne v cyklu přes dny:
   a) WorkingHours WHERE tenantId AND (barberId IN barberIds OR barberId IS NULL)
   b) ScheduleException WHERE tenantId AND date BETWEEN from AND to
        AND (barberId IN barberIds OR barberId IS NULL)
   c) Appointment WHERE tenantId AND barberId IN barberIds
        AND status IN ('CONFIRMED','ARRIVED','COMPLETED','PENDING_DEPOSIT')
        AND blockedUntil > rangeStartUtc AND startsAt < rangeEndUtc
   → v paměti seskup do Map<barberId, ...> a Map<dateISO, ...>

5. Pro každý den × barbera resolvuj pracovní okna PODLE PRIORITY (první shoda vyhrává):
   1) ScheduleException(barberId = barber, date)   CLOSED → [] ; CUSTOM_HOURS → [ta okna]
   2) ScheduleException(barberId = null,   date)   CLOSED → [] ; CUSTOM_HOURS → [ta okna]
   3) WorkingHours(barberId = barber, weekday)     všechny řádky pro ten weekday
   4) WorkingHours(barberId = null,   weekday)     všechny řádky pro ten weekday
   5) [] (zavřeno)

   POZOR: priorita je EXKLUZIVNÍ, ne kumulativní. Když má barber vlastní
   WorkingHours pro pondělí, hodiny salonu se IGNORUJÍ — nesjednocují se
   ani neprotínají. Když má barber CUSTOM_HOURS výjimku, ignoruje se
   i jeho vlastní WorkingHours.

6. Zavolej computeSlots s:
   gridOrigin    = ukotvi k PRVNÍMU workIntervalu tohoto dne, ne k půlnoci:
                     const openLocalMinutes = <startMinute prvního workIntervalu>;
                     const gridOrigin = new Date(
                       workIntervals[0].start.getTime() - openLocalMinutes * 60_000
                     );
                   → počítej ZNOVU pro každý den; přes DST hranici se offset mění
                   → prázdné workIntervals → computeSlots vůbec nevolej, vrať []
   earliestStart = max(now + minLeadTimeMinutes, první workInterval.start)
   latestStart   = min(poslední workInterval.end, now + maxAdvanceDays)
   allowBufferOverflow = false

   ŘAZENÍ (povinné): workIntervals SEŘAĎ podle start PŘED odvozením
   gridOrigin. Anchor vychází z workIntervals[0] a pořadí řádků z DB není
   garantované — bez řazení je mřížka závislá na tom, v jakém pořadí Postgres
   vrátí WorkingHours.

   DEV CHECK (ne heuristika): pro každý workInterval porovnej UTC offset
   zóny na jeho začátku a na jeho konci:
     const offStart = getTimezoneOffset(tz, interval.start);
     const offEnd   = getTimezoneOffset(tz, interval.end);
     if (offStart !== offEnd) → hlasitý warning do logu
   Toto skutečně detekuje, že přechod DST leží UVNITŘ pracovní doby, což
   kontrola "začíná před 04:00" jen odhadovala.

   Dělení okna v místě přechodu ZÁMĚRNĚ NEIMPLEMENTUJEME. Důvod: v kombinaci
   s whitelistem granularit dělících 60 (níž) je zbytkový dopad nulový, a
   jde o provoz otevřený přes 02:00–03:00, což barbershop není. Warning
   existuje pro den, kdy se to změní. Nepřidávej dělení bez zadání.

   VALIDACE tenant konfigurace: slotGranularityMinutes ověř Zodem proti
   {5,10,15,20,30,60}.

   HRANICE compute vs. konfigurace — explicitně, aby to nebylo rozporné:
   computeSlots je OBECNÁ funkce a musí korektně zvládnout jakoukoliv
   granularitu včetně 45 (proto to testuje test 17). Whitelist je omezení
   PRODUKTOVÉ konfigurace tenanta, ne omezení enginu. Test 17 tedy volá
   computeSlots přímo s granularitou 45 — neprochází resolverem ani Zodem
   a s whitelistem si neodporuje.

7. Slož AvailabilityResult, spočítej nearestSlot.
```

**Rozpočet na výkon:** 14 dní × 3 barbeři = **max 10 datových SELECTů** a **< 50 ms** čistého výpočtu. Když máš v kódu `await` uvnitř cyklu přes dny, děláš to špatně.

**`$queryRaw` je v `resolve.ts` ZAKÁZANÝ.** Raw SQL obchází Prisma tenant extension, takže izolace pak stojí jen na RLS — a celý smysl dvou vrstev je, že se navzájem kryjí. Prisma `include` bez preview `relationJoins` vygeneruje víc SELECTů než jeden; **to je v pořádku a je to zamýšlené.** Neoptimalizuj počet dotazů na úkor izolační vrstvy. Preview feature `relationJoins` v nosné datové vrstvě multi-tenant SaaS taky nezapínej.

### 3.4 Cache

```ts
unstable_cache(fn, keyParts, {
  revalidate: 30,
  tags: [`availability:${tenantId}`, `availability:${tenantId}:${barberId}`],
});
```

Invalidace (`revalidateTag`) při: vytvoření / zrušení / přesunu rezervace, změně `WorkingHours`, `ScheduleException`, `Service`, `ServiceBarber`, `Barber.isActive`.

**Cachuj JEN hromadně načtené DB vstupy** (`WorkingHours`, `ScheduleException`, `Appointment` pro celý rozsah). Vlastní `computeSlots` běží vždy nacachovaně mimo — je to čistá funkce v jednotkách milisekund a závisí na `now`.

Tím zmizí celý problém s `now` v cache key: cachovaná data na `now` nezávisí, a výpočet, který na něm závisí, se necachuje. **Nedávej `now` (ani zaokrouhlené) do cache key.**

---

## 4. TESTY `compute.test.ts` — 15 POVINNÝCH PŘÍPADŮ

**Nejdřív napiš `fixtures.ts`, ať jsou testy čitelné:**

```ts
// fixtures.ts
export const ZONE = "Europe/Prague";

/** "2026-04-13 09:00" → UTC Date, přes Europe/Prague */
export function pt(local: string): Date;

/** interval z lokálních časů */
export function iv(startLocal: string, endLocal: string): Interval;

/** základ: prázdný den, 09:00–18:00, grid 15, služba 45, buffer 0, bez limitů */
export function baseParams(over?: Partial<ComputeSlotsParams>): ComputeSlotsParams;

/** ["09:00","09:15",...] z výsledku, pro čitelné asserty */
export function localStarts(slots: Interval[]): string[];
```

**Referenční den pro testy: pondělí 13. 4. 2026** (běžný pracovní den, CEST, bez svátku). DST testy mají vlastní datum.

| # | Test | Vstup | Očekávaný výsledek |
|---|---|---|---|
| **1** | DST spring forward | WH 09:00–18:00 lokálně pro **28. 3. 2026** (CET) a **29. 3. 2026** (CEST) | 09:00 local 28.3. = **08:00 UTC**; 09:00 local 29.3. = **07:00 UTC**. Stejná lokální mřížka, jiný UTC offset. Test musí selhat na implementaci s fixním offsetem. |
| **2** | DST fall back | WH 09:00–18:00 pro **23. 10. 2026** (CEST) a **26. 10. 2026** (CET) | 09:00 local 23.10. = **07:00 UTC**; 09:00 local 26.10. = **08:00 UTC**. Žádné duplicitní starty, počet slotů stejný oba dny. |
| **3** | Služba delší než okno | WH 09:00–09:30, služba 45 | `[]` |
| **4** | Buffer nevejde do konce dne | WH 09:00–18:00, služba 45, **buffer 10**, `allowBufferOverflow: false` | poslední start **17:00** (17:00+55=17:55 ✓; 17:15+55=18:10 ✗) |
| **4b** | Totéž s povoleným přesahem | jako 4, ale `allowBufferOverflow: true` | poslední start **17:15** |
| **5** | Navazující rezervace | WH 09:00–18:00, busy 10:00–10:45, služba 45 | slot **10:45 existuje**; slot 10:00 a 10:15 a 10:30 neexistují. (`[)` semantika) |
| **6** | Dvě navazující rezervace | busy 10:00–10:45 a 10:45–11:30 | žádný slot v 10:00–11:30, první po nich **11:30**. Ověř, že se intervaly slouč. |
| **7** | Rezervace uprostřed | WH 09:00–18:00, busy 12:00–13:00, služba 45 | poslední start před pauzou **11:15**; první po ní **13:00** |
| **8** | Dělená směna | WH **11:00–14:00** + **15:00–20:00**, služba 40, buffer 5 | 2 bloky, celkem **28 slotů**; poslední před pauzou **13:15**, první po pauze **15:00**, poslední dne **19:15**; žádný start v 13:30–14:45 |
| **9** | Lead time | WH 09:00–18:00, `now` = 14:05 local, minLeadTime 60 → `earliestStart` 15:05, grid 15 | první slot **15:15** (ne 15:05) |
| **10** | Horizont | `latestStart` = daný den 12:00 | poslední slot začíná **≤ 12:00** |
| **11** | Grid nezávislý na obsazenosti | busy 10:07–10:52 (rezervace vytvořená adminem mimo mřížku) | mřížka zůstává na :00/:15/:30/:45 — první slot po ní **11:00**, ne 10:52 |
| **12** | Prázdná pracovní doba | `workIntervals: []` | `[]`, žádná výjimka |
| **13** | Nulová délka služby | `serviceDurationMinutes: 0` | hoď `InvalidServiceDurationError` — nevracej nekonečno slotů |
| **14** | Granularita 30 | WH 09:00–18:00, služba 45, grid 30 | starty **09:00, 09:30, ... 17:00**; celkem **17** slotů; 17:30 neexistuje (17:30+45=18:15) |
| **15** | Základní počet | WH 09:00–18:00, služba 45, buffer 0, grid 15, bez limitů | **34 slotů**, první **09:00**, poslední **17:15** |
| **16** | Pracovní doba mimo mřížku | WH **09:07–17:00** (CUSTOM_HOURS výjimka), služba 45, grid 15, `gridOrigin` podle §2 (anchor z otevření 09:07) | první slot **09:15**, ne 09:07. Ověřuje, že se mřížka drží anchoru a ne začátku volného úseku. Pozn.: na dni bez přechodu DST anchor reprodukuje zarovnání od lokální půlnoci, proto je 09:15 správně. |
| **17** | **Granularita nedělící 60 přes DST** | WH 09:00–18:00 dne **29. 3. 2026** (den přechodu), služba 45, **grid 45**, `gridOrigin` podle nové definice (§2) | první slot **přesně 09:00** lokálně. Tento test selže na staré definici (anchor = lokální půlnoc), kde by vyšel 09:15. Je to jediný test, který hlídá správnost `gridOrigin`. |

**Každý případ = samostatný `it()` s asertem na `localStarts()`, ne na počet.** Assert na `length` je slabý test — když se mřížka posune o 15 minut, počet zůstane stejný a test projde.

**Jeden test navíc, povinný:** spusť celou suite s `process.env.TZ = "America/New_York"` a pak `TZ = "UTC"`. **Výsledky musí být identické.** Přidej to jako npm skript `test:tz`. Tenhle jeden test odhalí většinu timezone bugů.

---

## 5. TESTY `resolve.test.ts` — 4 INTEGRAČNÍ

Proti testovací DB se seed daty.

| # | Test | Očekávání |
|---|---|---|
| **R1** | Priorita pracovní doby — 5 kombinací | (a) jen salon → dědí; (b) barber má vlastní WH → **ignoruje salon úplně**; (c) salon CLOSED výjimka → 0 slotů pro všechny; (d) barber CLOSED výjimka → 0 pro něj, ostatní nedotčení; (e) barber CUSTOM_HOURS → přepíše i vlastní WH |
| **R2** | Per-barber override | Tomáš (Střih 40 min / 500 Kč) vs Marek (45 min / 450 Kč) — sloty mají různou délku, `DaySlot.priceCzk` odpovídá, mřížka Tomáše má jiný poslední slot |
| **R3** | Statusy rezervací | `CANCELLED_BY_CLIENT` a `NO_SHOW` slot **uvolní**; `CONFIRMED`, `ARRIVED`, `COMPLETED`, `PENDING_DEPOSIT` **blokují** |
| **R4** | Tenant izolace | Rezervace tenanta B **neblokují** slot tenanta A ve stejném čase. Spusť i s vypnutým Prisma extensionem — RLS musí zachytit. |

**Plus výkonový test:** `resolveAvailability` pro 14 dní × 3 barbery → změř počet DB dotazů (Prisma `$on('query')` counter). **Počítej pouze datové SELECTy** — `BEGIN`, `COMMIT` a `SET LOCAL app.tenant_id` z RLS kontextu filtruj, jinak měříš režii transakce, ne svůj kód. **Assert ≤ 10.** Když jich je 40, máš N+1 přes dny nebo barbery.

**Plus izolační test raw cesty:** i když je `$queryRaw` v `resolve.ts` zakázaný, napiš test, který ověří, že RLS blokuje cross-tenant čtení i u přímého SQL. Je to pojistka na den, kdy někdo zákaz obejde.

---

## 6. ZAKÁZÁNO

1. **`new Date()` kdekoliv v `compute.ts` a `resolve.ts`.** `now` se injektuje. Přidej ESLint pravidlo `no-restricted-syntax` na `NewExpression[callee.name="Date"][arguments.length=0]` pro tyto soubory.
2. **Generování slotů do DB.** Žádná tabulka `Slot`, žádný materializovaný view.
3. **Ruční timezone matematika.** Žádné `+ 3600000`, žádné `getTimezoneOffset()`.
4. **`await` v cyklu přes dny nebo barbery.**
5. **Float pro čas i peníze.** Minuty i Kč jsou `Int`.
6. **Změna Prisma schématu.** Když ti schéma nestačí, **zastav a nahlas to** s konkrétním návrhem. Neupravuj ho sám.
7. **Jakékoliv UI, API routa, komponenta.** Ani „pro otestování". Testy jsou v Vitestu.
8. **Sjednocování pracovní doby salonu a barbera.** Priorita je exkluzivní (§3.3 krok 5).
9. **Změna typu `busyIntervals`.** Je to generický vstup právě proto, aby do něj šly ve v2 nasypat externí kalendářové události.

---

## 7. DELIVERABLES

- [ ] 6 souborů z §1
- [ ] 18 testů v `compute.test.ts` (1–17 + 4b) — všechny zelené
- [ ] 6 testů v `resolve.test.ts` (R1–R4 + výkonový + izolace raw cesty)
- [ ] `pnpm test:tz` zelený ve třech zónách (UTC, Europe/Prague, America/New_York)
- [ ] `pnpm typecheck && pnpm lint` čisté
- [ ] `docs/DECISIONS.md`: volba time knihovny, cache strategie pro `now`, cokoliv, co jsi rozhodl mimo tento dokument
- [ ] `src/lib/availability/README.md`: 10 řádků o tom, jak engine funguje a kde je hranice compute/resolve

## 8. CHECKPOINT REPORT

Až budeš hotový, napiš mi přesně toto a **nepokračuj na Fázi 3**:

```
FÁZE 2 — HOTOVO

Testy:        X/24 zelených
test:tz:      UTC ✓ / Prague ✓ / New_York ✓
DB dotazy:    N datových SELECTů pro 14 dní × 3 barbery (limit 10)
Compute čas:  N ms pro 14 dní × 3 barbery (limit 50)

Rozhodnutí mimo specifikaci:
  1. ...

Nalezené chyby ve specifikaci:
  1. ...

Co mě znepokojuje:
  1. ...
```

Poslední dvě sekce nevyplňuj „nic" jen proto, abys je odškrtl. Specifikace není bezchybná a ty v ní něco najdeš — chci to vědět.
