# BUILD FÁZE 6b — KLIENTI, SLUŽBY, TÝM, PRACOVNÍ DOBA, NASTAVENÍ, STATISTIKY

<!-- CANONICAL · PHASE-6b v1.0 · 2026-07-25 -->

> Navazuje na `docs/PHASE-6a.md`, `docs/HANDOFF.md` a `docs/SPEC.md` (§13, §15, §16). Když si dokumenty odporují, platí tento pro fázi 6b a **řekni mi to nahlas**.
>
> **Riziko této fáze je konfigurační, ne technické.** Šest obrazovek CRUD nad existujícím schématem. Ale nastavení, které tenant nastaví špatně, protože mu UI implikovalo něco jiného, než co engine dělá, se projeví jako rezervace v době, kdy je zavřeno — a bude to vypadat jako bug systému, ne jako chyba v nastavení. Nejnebezpečnější obrazovka je **pracovní doba** (§4).
>
> **Rozsah:** šest admin obrazovek. **Žádný waitlist admin** (patří k Fázi 7), **žádný onboarding** (Fáze 8), **žádná změna booking core ani availability enginu** kromě autorizované v §2.3.

---

## 0. PREREQUISITES

Ověř proti repozitáři a **potvrď jednotlivě**. Cokoliv chybí → **zastav a nahlas**:

- [ ] **6a uzavřená checkpointem**, matice oprávnění 3 role × 5 akcí zelená
- [ ] `requireRole`, `appointmentScope`, `resolveActiveTenant` fungují a jsou používané ve všech admin actions
- [ ] Auth.js magic link přes `EmailChannel`, database sessions
- [ ] Admin shell s `AlertBanner` a `TenantSwitcher`
- [ ] Drag&drop v kalendáři prokazatelně volá `rescheduleBooking` (spy test)
- [ ] `src/server/clients/stats.ts` existuje a počítá odvozené statistiky přes `groupBy` (HANDOFF §5.4/28c)
- [ ] `Client` **nemá** `visitCount`, `noShowCount`, `lastVisitAt`
- [ ] `workSchedule.ts` je jediná implementace pětiúrovňové kaskády priority (HANDOFF §5.2/10)
- [ ] `mark-no-shows` cron vytváří návrhy, nikdy nemění status

**Balíčky, které smíš instalovat** (a jen tyto): `recharts`. Nic dalšího bez dotazu.

**Schéma měnit MŮŽEŠ** jen podle §2.2. Autorizovaná změna mimo tuto fázi je jen ta v §2.3.

---

## 1. CO STAVÍŠ

```
src/app/(admin)/app/
  klienti/page.tsx        klienti/[id]/page.tsx
  sluzby/page.tsx
  tym/page.tsx
  pracovni-doba/page.tsx
  nastaveni/page.tsx
  statistiky/page.tsx

src/server/admin/
  clients.ts        seznam, detail, poznámka, blokace, GDPR export/anonymizace
  services.ts       CRUD + per-barber override matice
  team.ts           pozvánky, role, deaktivace
  schedule.ts       pracovní doba a výjimky, validace efektivních hodin
  settings.ts       branding, politika, kontrast
  stats.ts          agregace (definice metrik v §7)

src/components/admin/
  ClientTable.tsx  ClientDetail.tsx  GdprActions.tsx
  ServiceForm.tsx  ServiceBarberMatrix.tsx
  TeamTable.tsx    InviteDialog.tsx
  WeekHoursEditor.tsx  ExceptionCalendar.tsx  EffectiveHoursPreview.tsx
  SettingsForm.tsx  ColorPicker.tsx
  StatCard.tsx     UtilizationChart.tsx  RevenueChart.tsx
```

---

## 2. ZMĚNY SCHÉMATU

### 2.1 Nic, co není níž

### 2.2 Autorizované v této fázi

```prisma
model Client {
  phoneE164 String?    // BYLO String — kvůli GDPR anonymizaci (§8.2)
  // unique [tenantId, phoneE164] zůstává; Postgres dovolí víc NULL hodnot
}
```

Migrace `make_client_phone_nullable_for_gdpr`.

**Důsledek, který musíš projít celým kódem:** každé vyhledání klienta podle telefonu musí NULL zvládnout. Anonymizovaný klient se nesmí spárovat s novou rezervací.

### 2.3 Autorizovaná oprava mezery ve Fázi 3

**`Tenant` chybí v seznamu modelů, které invalidují cache dostupnosti.**

Prisma cache extension z Fáze 3 §5.2 invaliduje na `Appointment`, `WorkingHours`, `ScheduleException`, `Service`, `ServiceBarber`, `Barber`. Ale `Tenant.slotGranularityMinutes`, `minLeadTimeMinutes` a `maxAdvanceDays` dostupnost **přímo ovlivňují** — takže změna v nastavení se do 30 sekund neprojeví a tenant si bude myslet, že mu nastavení nefunguje.

**Přidej `Tenant` do seznamu modelů extensionu.** Invaliduj celý tenant tag (granularitu neznáš a nemá smysl ji odvozovat). Zapiš do `DECISIONS.md` jako opravu mezery Fáze 3 a přidej test.

---

## 3. KLIENTI

### 3.1 Seznam

- Hledání podle jména a telefonu (normalizuj dotaz na E.164 před porovnáním, jinak „777 123 456" nikoho nenajde)
- Řazení podle poslední návštěvy, jména, počtu no-show
- **Odvozené statistiky přes `groupBy`**, nikdy z čítačů (HANDOFF §5.4/28c)
- Vizuální příznak u blokovaných klientů a u těch s `emailInvalidAt` / `emailComplainedAt`

### 3.2 Detail

Historie rezervací (včetně zrušených a no-show), interní poznámka, blokace, GDPR akce (§8).

**Telefon jako `tel:` link.** Personál z detailu klienta volá — nenuť ho číslo opisovat.

### 3.3 Oprávnění

Čtení: všechny role. **GDPR výmaz: pouze OWNER** (SPEC §15). Blokace: OWNER a MANAGER.

---

## 4. PRACOVNÍ DOBA — nejnebezpečnější obrazovka fáze

### 4.1 Proč je nebezpečná

Engine používá **exkluzivní** prioritu (HANDOFF §5.2/9): když má barber vlastní `WorkingHours` pro pondělí, hodiny salonu se **ignorují** — nesjednocují se ani neprotínají.

Naivní UI ukáže „Salon: 9–18" a „Marek: 8–20" a uživatel si přečte, že Marek pracuje 9–18 (protože salon má přednost) nebo 8–20 (protože override). **Engine udělá 8–20, tedy Marek je rezervovatelný v době, kdy je salon zavřený.** Tenant to zjistí od klienta, který stál před zamčenými dveřmi.

### 4.2 Semantiku enginu NEMĚŇ, ale UDĚLEJ JI VIDITELNOU

Engine je otestovaný a rozhodnutý. Řešení je v UI:

1. **`EffectiveHoursPreview`** — vždy zobraz **výsledné** hodiny pro vybraného barbera a týden, spočítané **existující funkcí `workSchedule.ts`**. Nepočítej to v UI znovu; jediný zdroj pravdy.
2. **Explicitní popis režimu** u přepínače: „Vlastní hodiny **nahrazují** hodiny salonu, nesčítají se ani se neomezují."
3. **Varování, ne blokace,** když barberovy hodiny leží mimo hodiny salonu: „Marek má v pondělí 8:00–20:00, salon 9:00–18:00. Marek bude rezervovatelný i mimo otevírací dobu salonu." + explicitní potvrzení.
   Blokace by byla chyba — existuje legitimní případ, kdy má barber klíče a chodí dřív.

### 4.3 Editor

- Týdenní mřížka, dva režimy: **hodiny salonu** (`barberId = null`) a **hodiny barbera**
- Víc intervalů na den (dělená směna) — přidávání a mazání řádků
- Časy na mřížce `slotGranularityMinutes` tenanta
- Validace: `startMinute < endMinute`, intervaly v jednom dni se nesmí překrývat
- **Ukládej minuty od lokální půlnoci**, nikdy timestamp (HANDOFF §5.3/16)

### 4.4 Výjimky

- Kalendářový picker, `CLOSED` nebo `CUSTOM_HOURS`, rozsah dat (dovolená = N dní najednou)
- `barberId = null` → celý salon (svátek, provozní uzavírka)
- Výjimka **přepíše i vlastní `WorkingHours` barbera** — napiš to v UI
- **Varování při konfliktu s existujícími rezervacemi:** „V tomto období je 7 rezervací. Zavření je nezruší — zůstanou v kalendáři a musíte je přesunout nebo zrušit ručně." + seznam s odkazy do kalendáře.

**Nikdy nic nerušej automaticky.** Hromadné automatické zrušení sedmi rezervací kvůli tomu, že někdo zadal dovolenou o den delší, je nevratná škoda.

---

## 5. SLUŽBY

### 5.1 CRUD

Název, popis, délka, buffer, cena (celé Kč, `Int`), aktivní, řazení.

**Mazání služby neexistuje — jen `isActive = false`.** `Appointment.serviceId` je povinný FK a historie na službu odkazuje. Tvrdý delete by buď selhal, nebo (při cascade) smazal rezervace. Soft delete jediná varianta; napiš to i do UI („Deaktivovaná služba zmizí z rezervačního formuláře, historie zůstane").

### 5.2 Matice per-barber override

Tabulka barbeři × služby. V buňce délka a cena.

- **Prázdná buňka = dědí ze služby.** Napiš to v hlavičce, ne do tooltipu.
- Odškrtnutí služby u barbera, který na ni má budoucí rezervace → **varování se seznamem**, ne blokace
- Buffer se z `ServiceBarber` **neodvozuje nikdy** — vždy `Service.bufferMinutes` (Fáze 2 §3.3)

### 5.3 Změna ceny nemá retroaktivní efekt

Rezervace nesou snapshot. Změna ceníku neovlivní existující rezervace ani statistiky za minulé období (§7.2). **Napiš to v UI**, jinak se tenant bude ptát, proč se mu nezměnily tržby.

---

## 6. TÝM

### 6.1 Pozvánka je jen členství plus přihlašovací odkaz

Protože auth je magic link, **nepotřebuješ samostatný invite token.** Pozvat člena = vytvořit `User` (pokud neexistuje) + `Membership` s rolí + poslat přihlašovací odkaz. Žádná paralelní invite tabulka.

Šablona `team_invite`: kdo zve, do jakého salonu, jaká role, odkaz na přihlášení.

### 6.2 Role a vazba na barbera

- `Membership.barberId` je **unique** → jeden `Barber` = maximálně jeden uživatel
- **Role BARBER vyžaduje `barberId`.** Uložení BARBERa bez vazby zakaž — 6a se na tenhle nekonzistentní stav chová jako `Forbidden` a barber by neviděl nic
- Změna role z BARBER na MANAGER: `barberId` odpoj, `Barber` záznam nech (má rezervace)

### 6.3 Guardraily, které musí existovat

- **Nelze odebrat nebo degradovat posledního OWNERa.** Bez toho si tenant sám sebe vymkne ze systému.
- **Nelze degradovat sám sebe**, když jsi jediný OWNER
- Odebrání členství → database sessions ztrácejí přístup okamžitě (6a), **ale běžící rezervace zůstávají**
- **Deaktivace barbera (`isActive = false`) nezruší jeho budoucí rezervace.** Odebere ho jen z nabídky nových termínů. Varování: „Marek má 12 rezervací v příštích 30 dnech. Deaktivace je nezruší — zůstanou v kalendáři." + seznam.

### 6.4 Oprávnění

Celá obrazovka **pouze OWNER** (SPEC §15). MANAGER ani BARBER ji nevidí a jeho server actions musí `requireRole(["OWNER"])`.

---

## 7. STATISTIKY — definice metrik jsou důležitější než grafy

Tenant bude čísla porovnávat s tím, co si spočítal sám. Když nebudou definice explicitní, bude tvrdit, že systém počítá špatně. **Každou metriku napiš do UI včetně definice** (rozbalovací „Jak se to počítá").

### 7.1 Vytíženost

```
vytíženost = obsazené minuty / dostupné pracovní minuty
```

- **Čitatel:** součet `durationMinutes + Service.bufferMinutes` pro rezervace ve stavech `CONFIRMED`, `ARRIVED`, `COMPLETED` v období. Buffer se **počítá** — je to reálně zablokovaný čas.
- **Jmenovatel:** součet pracovních minut z **`workSchedule.ts`**, ne z ručního výpočtu. Zohledňuje výjimky a dovolené.
- Zrušené a no-show se do čitatele **nepočítají** (čas byl volný, i když se nevyužil).

### 7.2 Tržby

- **Výhradně z `Appointment.priceCzk` snapshotů, NIKDY z aktuálního `Service.priceCzk`.** Jinak se historické tržby změní ve chvíli, kdy tenant upraví ceník — a to je bug, který zničí důvěru v celý modul.
- Počítají se **jen `COMPLETED`** rezervace. `CONFIRMED` je budoucnost, ne příjem.
- Zobraz i „potenciál" (`CONFIRMED` v budoucnosti) jako **oddělené číslo**, nikdy sečtené s tržbami.

### 7.3 No-show rate

```
no-show rate = NO_SHOW / (COMPLETED + NO_SHOW)
```

Zrušené rezervace do jmenovatele **nepatří** — zrušení je žádoucí chování, které chceme podporovat, ne penalizovat. Jiný jmenovatel dá dramaticky jiné číslo, proto to musí být v UI napsané.

### 7.4 Bucketování podle dnů v zóně tenanta

Rezervace ve 22:30 lokálního času spadne při UTC bucketování do **následujícího dne**. Všechno seskupování podle dne, týdne a měsíce jde přes zónu tenanta a `src/lib/format.ts`.

### 7.5 Ostatní

- Top služby podle počtu a podle tržeb (dvě různá řazení, ne jedno)
- Top barbeři podle tržeb a vytíženosti
- Období: 7 / 30 / 90 dní a vlastní rozsah
- **BARBER vidí jen svá čísla** (`appointmentScope`), OWNER a MANAGER všechna

### 7.6 Výkon

Agregace dělej v DB (`groupBy`, agregační funkce), ne načtením rezervací do paměti. Pro 90denní období s třemi barbery **max 6 dotazů**. Napiš skutečný počet do reportu.

---

## 8. NASTAVENÍ A GDPR

### 8.1 Nastavení

| Skupina | Pole | Poznámka |
|---|---|---|
| Branding | `logoUrl`, `accentColor`, `heroImageUrl` | kontrast (§8.3) |
| Kontakt | adresa, telefon, e-mail, Instagram, mapy | `Tenant.email` je `Reply-To` všech notifikací |
| Politika | `minLeadTimeMinutes`, `maxAdvanceDays`, `cancelDeadlineHours`, `rescheduleDeadlineHours`, `allowClientCancel`, `allowClientReschedule`, `cancellationPolicyText` | mění dostupnost → §2.3 |
| Slotování | `slotGranularityMinutes` | **whitelist {5,10,15,20,30,60}** (Fáze 2) |
| Waitlist | `waitlistEnabled`, `waitlistOfferTtlMinutes`, `waitlistMode` | zašedlé, „Připravujeme" — Fáze 7 |
| Doména | `customDomain` | **jen ukládej hodnotu.** Napojení DNS a certifikátu není v1 — napiš to v UI, ať tenant nečeká, že to zafunguje. |

Celá obrazovka **pouze OWNER**.

### 8.2 GDPR

**Export:** JSON se vším o klientovi — rezervace, odeslané notifikace, záznamy v `AuditLog`, které se ho týkají. Ke stažení, ne e-mailem.

**Výmaz je ANONYMIZACE, ne `DELETE`** (SPEC §16):
- `name` → `"Smazaný klient"`
- `phoneE164` → `NULL` (proto §2.2), `email` → `NULL`, `note` → `NULL`
- **Rezervace zůstávají** — jinak zmizí historické tržby a statistiky se rozejdou
- Snapshoty v rezervacích (`serviceNameSnapshot`, `priceCzk`) zůstávají; osobní údaj v nich není

Obojí **pouze OWNER**, obojí do `AuditLog`, obojí s potvrzovacím dialogem, který explicitně říká, co se stane a že to nelze vzít zpět.

### 8.3 Kontrast accentColor

Validace existuje z Fáze 4. Tady ji zviditelni: při volbě barvy ukaž **live náhled** a při nedostatečném ratiu (WCAG AA) varuj s vysvětlením, že se použije výchozí barva. Neblokuj uložení — jen jasně řekni, co se stane.

---

## 9. TESTY

### Oprávnění (povinné, parametrizovaně)
- 3 role × 6 obrazovek: čtení i zápis, včetně **přímého volání server action** s rolí, která na to nemá právo
- `/app/tym` a `/app/nastaveni`: MANAGER a BARBER dostanou `Forbidden`, ne prázdnou stránku
- GDPR výmaz: MANAGER `Forbidden`, OWNER projde
- BARBER ve statistikách vidí **jen svá** čísla

### Pracovní doba
- `EffectiveHoursPreview` vrací **totéž** co `workSchedule.ts` pro 5 kombinací výjimek (regrese na duplikaci logiky)
- Barberovy hodiny mimo hodiny salonu → **varování, uložení projde**
- Výjimka `CLOSED` v období s rezervacemi → varování se správným počtem, **žádná rezervace se nezruší**
- Překrývající se intervaly v jednom dni → validační chyba
- Uložené hodnoty jsou minuty od lokální půlnoci, ne timestamp

### Služby a tým
- Deaktivace služby: zmizí z veřejné dostupnosti, historie a existující rezervace nedotčené
- Tvrdý `DELETE` služby není nikde v kódu
- Odškrtnutí služby u barbera s budoucími rezervacemi → varování, data nedotčená
- Deaktivace barbera: budoucí rezervace **zůstanou** a jsou dál vidět v kalendáři
- Poslední OWNER: nelze odebrat, nelze degradovat, ani sám sebe
- BARBER bez `barberId` nelze uložit
- Pozvánka vytvoří `User` + `Membership` + `team_invite` řádek ve frontě; **žádná invite tabulka neexistuje**

### Statistiky
- Tržby po **zdražení ceníku** se za minulé období **nezmění** (regrese na §7.2)
- Tržby počítají jen `COMPLETED`; `CONFIRMED` je v odděleném čísle
- No-show rate se zrušenými rezervacemi v datech dá stejné číslo jako bez nich
- Vytíženost: jmenovatel pochází z `workSchedule.ts` a respektuje výjimku `CLOSED`
- Rezervace ve 22:30 lokálně padne do **správného** dne (test se serverem v UTC)
- 90denní období × 3 barbeři → **max 6 dotazů**

### Nastavení a GDPR
- Změna `slotGranularityMinutes` **invaliduje** cache dostupnosti (regrese na §2.3)
- `slotGranularityMinutes = 45` → validační chyba (whitelist)
- Anonymizace: jméno změněno, telefon a e-mail `NULL`, **rezervace a tržby zachovány**
- Anonymizovaný klient se **nespáruje** s novou rezervací na stejné číslo
- Export obsahuje rezervace, notifikace i audit záznamy
- Anonymizace i export jsou v `AuditLog`

### Ostatní
- `axe` scan na všech 6 obrazovkách → 0 serious/critical
- Časy a data všude v zóně tenanta

---

## 10. ZAKÁZÁNO

1. **Změna semantiky priority pracovní doby.** Exkluzivní zůstává exkluzivní; řeší se to UI, ne enginem.
2. **Duplikace kaskády priority.** `EffectiveHoursPreview` volá `workSchedule.ts`.
3. **Tvrdý `DELETE`** služby, barbera nebo klienta. Soft delete a anonymizace.
4. **Automatické rušení rezervací** při zavření provozovny, dovolené nebo deaktivaci barbera. Vždy jen varování se seznamem.
5. **Tržby z aktuálního `Service.priceCzk`.** Výhradně ze snapshotů.
6. **Sečtení tržeb a „potenciálu"** do jednoho čísla.
7. **Bucketování podle UTC.**
8. **Metrika bez definice v UI.**
9. **Načítání rezervací do paměti** kvůli agregaci.
10. **Blokace uložení** při nedostatečném kontrastu barvy nebo při hodinách mimo otevírací dobu — varuj, nezakazuj.
11. **Samostatná invite tabulka.**
12. **Ruční `revalidateTag`.** Přes extension (§2.3).
13. **Odebrání nebo degradace posledního OWNERa.**
14. **`toLocaleString` bez `timeZone`.**
15. **Waitlist admin obrazovka** (Fáze 7), **onboarding** (Fáze 8).
16. **Jakákoliv jiná změna v `src/server/booking/` a `src/lib/availability/`** než §2.3.

---

## 11. DELIVERABLES

- [ ] Soubory z §1
- [ ] Migrace `make_client_phone_nullable_for_gdpr`
- [ ] `Tenant` přidán do invalidačního extensionu + test (§2.3)
- [ ] Všechny testy z §9 zelené
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm test:tz && pnpm build` čisté
- [ ] `docs/DECISIONS.md`: definice všech metrik, oprava mezery Fáze 3, GDPR anonymizační strategie
- [ ] Screenshoty do `docs/screens/admin/`: pracovní doba s `EffectiveHoursPreview` a varováním, matice služeb, tým, statistiky, GDPR potvrzovací dialog

## 12. CHECKPOINT REPORT

```
FÁZE 6b — HOTOVO

Testy:              X/Y (celý projekt X/Y)
Matice oprávnění:   3 role × 6 obrazovek, X/36 zelených
Dotazy statistik:   N pro 90 dní × 3 barbery (limit 6)
axe:                6/6 obrazovek bez serious/critical

Rozhodnutí mimo specifikaci:
  1. ...

Nalezené chyby ve specifikaci:
  1. ...

Co mě znepokojuje:
  1. ...
```

Poslední dvě sekce nevyplňuj „nic". V šesti fázích se v zadání našlo patnáct chyb, z toho pět vážných — a poslední z nich (`priceCzk` při přesunu) byla přesně z téhle kategorie: tichá, produkčně drahá a testy ji nezachytily.

**Po checkpointu STOP. Fázi 7 nezakládej.**
