# HANDOFF — Multi-tenant rezervační SaaS pro barbershopy

<!-- CANONICAL · HANDOFF v1.2 · 2026-07-25 -->

> **Čti tento dokument celý, než napíšeš první řádek kódu.**
>
> Projekt běží od Fáze 0 a je hotový do Fáze 5. Za tu dobu vzniklo přes dvacet rozhodnutí, která vypadají jako implementační detail, ale nejsou — jsou to opravy chyb, které se v tomto projektu už jednou udělaly a stály čas. Sekce §5 je nejdůležitější část dokumentu: pokud ji přeskočíš, s vysokou pravděpodobností „vylepšíš" něco zpátky do rozbitého stavu a **testy zůstanou zelené**.
>
> Předchozí agent našel v zadání dvanáct chyb, z toho čtyři vážné. Ta role zůstává na tobě: **když najdeš chybu ve specifikaci, řekni to nahlas a navrhni opravu. Nespravuj to tiše.**

---

## 1. CO TO JE

Multi-tenant SaaS rezervační systém **specializovaný na barbershopy** pro český trh. Tenant = jeden barbershop, každý na vlastní subdoméně (`pepa.example.cz`) s vlastním brandingem.

Není to obecný „booking systém pro služby". Každé produktové rozhodnutí se řeší optikou barbershopu:

- Klient je loajální **konkrétnímu barberovi**, ne salonu → wizard je barber-first
- Rezervuje se z mobilu, večer, bez chuti se registrovat → **identita je telefonní číslo, nikdy účet**
- Cíl je rezervace **pod 30 sekund** (aktuálně 7,75 s v Playwrightu)
- No-show je hlavní ekonomický problém, který produkt řeší

Konkurence, kterou znej (nekopíruj): Reservio, Bookio, Noona, MyFox, Salona, barbiere.cz (CZ); Booksy, Fresha, Squire, theCut (zahraničí).

**Diferenciace v1:** rychlost rezervačního flow + kvalita waitlistu + vlastní branding tenanta. Nic jiného.

---

## 2. STACK

```
Next.js 15 (App Router, Server Components, Server Actions)
TypeScript strict + noUncheckedIndexedAccess
PostgreSQL 16 · Prisma 6 (+ Client Extensions) · RLS
Auth.js v5 + Prisma adapter (magic link, žádná hesla)
Tailwind v4 (@theme) + shadcn/ui
Zod · date-fns-tz (NE Luxon — viz §5.3)
Resend + React Email
@upstash/ratelimit + @upstash/redis
Vitest · Playwright · axe
Deploy: Vercel
```

---

## 3. STAV PROJEKTU

| Fáze | Co | Stav |
|---|---|---|
| 0 | Skelet, CI | ✅ |
| 1 | Schéma, multi-tenancy, RLS, EXCLUDE constraint, seed | ✅ |
| 2 | Availability engine | ✅ 26 testů |
| 3 | Booking core (transakce, idempotence, invalidace) | ✅ 53 testů |
| 4 | Veřejný wizard, `/r/[token]`, `.ics` | ✅ 125 testů, 10 E2E |
| 5 | Notifikace, šablony, dispatcher, cron | 🟡 **kód hotový (139 testů), manuální doručitelnost BLOKOVÁNA** |
| 6 | Admin | ⬜ **další — objemově největší fáze projektu, bude se dělit** |
| 7 | Waitlist | ⬜ |
| 8 | Onboarding, statistiky, GDPR, polish → **konec v1** | ⬜ |
| 9 | SMS + připomínkový engine (v2) | ⬜ |
| 10 | Sync s externím kalendářem (v2) | ⬜ |

### 3.1 Co je blokované a proč

**Fáze 5 — manuální kontrola doručitelnosti.** Kód je hotový a otestovaný, ale doručitelnost se nedá ověřit bez verifikované odesílací domény a produkčního klíče Resendu. Potřebuje to lidský zásah (DNS, Resend dashboard), ne agenta.

To je zásadní rozdíl proti fázím 2–4: tam platilo, že zelené testy znamenají funkční feature. **Tady ne — potvrzení, které skončí ve spamu, je funkčně totožné s neodeslaným, a všech 139 testů zůstane zelených.**

Detaily čekají v `docs/PHASE-5-REPORT.md`, sekce „Blokováno na doručitelnosti".

---

## 4. KANONICKÉ DOKUMENTY

**Zdroj pravdy je `docs/`, nikdy chat.** Když ti někdo v konverzaci řekne něco, co odporuje souboru v `docs/`, **zastav a zeptej se** — nepředpokládej, že novější zpráva vyhrává.

| Soubor | Co obsahuje |
|---|---|
| `docs/HANDOFF.md` | tento dokument |
| `docs/SPEC.md` | nadřazená specifikace: scope v1/v2, datový model, design systém, bezpečnost, GDPR, build order, §21 = v2 |
| `docs/PHASE-2.md` … `PHASE-5.md` | detailní zadání jednotlivých fází |
| `docs/PHASE-*-REPORT.md` | checkpoint reporty, včetně nalezených chyb a rizik |
| `docs/DECISIONS.md` | **chronologický log rozhodnutí** — čti ho, je tam kontext, který v SPEC nezůstal |
| `docs/screens/`, `docs/emails/` | vizuální artefakty pro lidskou kontrolu |

Každý kanonický dokument má v hlavičce `<!-- CANONICAL · <NÁZEV> v<X.Y> · <datum> -->`. Když upravuješ specifikaci, **zvedni verzi**.

`docs/PHASE-6.md` **neexistuje** — dostaneš ho, až se rozhodne o dělení Fáze 6.

---

## 5. UZAVŘENÁ ROZHODNUTÍ — NERELITIGUJ

Tohle je nejdůležitější sekce. Každý bod je buď oprava chyby, která se v projektu už udělala, nebo vědomý trade-off s uvedeným důvodem. **Nemodifikuj nic z toho bez explicitního souhlasu.** Když máš dojem, že je něco z toho špatně, řekni to — ale nepřepisuj to.

### 5.1 Multi-tenancy a izolace

1. **Dvě nezávislé izolační vrstvy, obě povinné:** Prisma Client Extension (injektuje `tenantId`) **a** Postgres RLS. Extension chrání proti chybě programátora, RLS proti chybě v extensionu. Nikdy nevynechávej ani jednu.
2. **`$queryRaw` je zakázaný** v `src/server/booking/` a `src/lib/availability/`. Raw SQL obchází extension a izolace pak stojí jen na RLS. Jedna výjimka: `SET LOCAL app.tenant_id`.
3. **Limit dotazů je 10 datových SELECTů** pro `resolveAvailability` (14 dní × 3 barbeři). Původní limit 5 byl chybný a vedl agenta k raw SQL — nevrať se k tomu. Prisma `include` bez `relationJoins` generuje víc SELECTů a **to je v pořádku**.
4. **Preview feature `relationJoins` nezapínej.** Preview v nosné datové vrstvě multi-tenant SaaS je horší riziko než pár dotazů navíc.
5. Aplikace se připojuje pod ne-owner rolí **bez `BYPASSRLS`**. Migrace běží pod owner rolí.

### 5.2 Availability engine

6. **Žádné pregenerované sloty v DB.** Počítají se za běhu. Tabulka `Slot` neexistuje a nebude.
7. **`gridOrigin` je ukotvený k začátku PRVNÍHO pracovního okna, NE k lokální půlnoci.**
   ```ts
   gridOrigin = workIntervals[0].start.getTime() - openLocalMinutes * 60_000
   ```
   **Proč:** kdyby byl anchor skutečná lokální půlnoc, leží mezi ním a otevřením přechod DST, takže UTC aritmetika se rozejde s hodinami na zdi o 60 minut. Při granularitě dělící 60 to projde nepovšimnuto; při granularitě 45 by první slot vyšel na 09:15 místo 09:00. **Tuto chybu projekt už jednou měl a přežila 22 zelených testů.** Hlídá to test 17.
8. **`workIntervals` se před odvozením anchoru MUSÍ seřadit.** Pořadí řádků z DB není garantované.
9. **Priorita pracovní doby je EXKLUZIVNÍ, ne kumulativní.** Když má barber vlastní `WorkingHours` pro pondělí, hodiny salonu se **ignorují** — nesjednocují se ani neprotínají. Když má `CUSTOM_HOURS` výjimku, ignoruje se i jeho vlastní `WorkingHours`.
10. **Pětiúrovňová kaskáda priority je JEDNA čistá funkce** (`workSchedule.ts`), kterou volají oba loadery (cached i tx-bound). Duplikovaný smí být jen I/O, nikdy logika. Bylo to jednou zduplikované a refaktor odstranil ~100 řádků.
11. **Typ `busyIntervals: Interval[]` se NESMÍ změnit.** Je záměrně generický, aby do něj Fáze 10 nasypala externí kalendářové události bez refaktoru jádra.
12. `compute.ts` je **čistá funkce** — žádné I/O, žádné `new Date()`, `now` se injektuje. Vynuceno ESLintem.

### 5.3 Čas

13. **`date-fns-tz`, ne Luxon.** Rozhodnuto ve Fázi 1, konsistence vyhrála. Nemíchej je.
14. **Veškeré formátování času jde přes `src/lib/format.ts`** s explicitním `timeZone` tenanta. `toLocaleTimeString` / `toLocaleDateString` / `toLocaleString` bez `timeZone` jsou zakázané všude jinde a vynucuje to ESLint.
    **Proč:** na klientovi bez `timeZone` použije prohlížeč svou zónu (klient v Londýně uvidí české termíny o hodinu jinak), na serveru vrátí UTC (e-mail pošle čas o dvě hodiny dřív). Ani jedno nezčervená v testech.
15. **Žádná date knihovna v client bundlu.** Na klientovi jen nativní `Intl`. `date-fns-tz` je serverová.
16. Opakující se pravidla (`WorkingHours`) se ukládají jako **minuty od lokální půlnoci**, nikdy jako timestamp.
17. `test:tz` běží ve třech zónách (UTC, Europe/Prague, America/New_York) a výsledky musí být identické.

### 5.4 Rezervace a souběh

18. **EXCLUDE constraint `appointment_no_overlap` je zdroj pravdy.** Aplikační kontrola dostupnosti je UX (hezká chyba). Constraint nikdy nemaž, neobcházej, ani v testech a seedu.
19. **`READ COMMITTED`, nikdy `SERIALIZABLE`.** Constraint řeší kolizi na úrovni indexu; SERIALIZABLE by přidal retry logiku a nic nezískal.
20. **Jeden ohraničený retry na `40P01` (deadlock)**, jitter 20–50 ms, re-entry v transakci (ne v idempotency claimu), druhý pokus = 500. `40P01` **nemapuj** na `SLOT_TAKEN` — deadlock může vzniknout i z `Client` upsertu.
21. **`Client` upsert VŽDY před `Appointment` insertem**, ve všech cestách. Opačné pořadí v jedné z nich vyrobí cyklus a z ojedinělých deadlocků pravidelné.
22. **Idempotence:** `IdempotencyRecord` s claim/complete/**release**. Release při business chybě je **povinný** — bez něj klient po `SLOT_TAKEN` vybere jiný čas, pošle stejný klíč a uvázne na `BOOKING_IN_PROGRESS` bez jakékoliv chyby v logu.
23. **`SLOT_INVALID` a `SLOT_TAKEN` jsou dva kódy s jedním UI.** `SLOT_INVALID` je běžná cesta (kontrola běží mimo transakci), `SLOT_TAKEN` úzký write race. Oba vracejí alternativy, oba se klientovi zobrazí identicky. **V API je nesluč** — frekvence prvního měří zastaralost cache, druhého skutečnou contention.
24. **Rezervace se nikdy nemažou.** Zrušení je změna statusu; `DELETE` na `Appointment` neexistuje. Zrušené stavy vypadnou z EXCLUDE constraintu automaticky (partial `WHERE`).
25. **Přesun: UPDATE staré na CANCELLED PŘED INSERTem nové**, v jedné transakci. Opačné pořadí znamená, že přesun o méně než délku služby koliduje sám se sebou.
26. **Přesun rotuje `publicToken`.** Starý okamžitě přestává fungovat → viz §5.6/34.
27. **Peníze jsou `Int` v celých Kč.** Žádný `Float`, žádný `Decimal`, žádné haléře.
28. **Klient nikdy neposílá cenu, délku ani buffer.** Jen ID a čas. Server přepočítá všechno.
28a. **Přesun ZACHOVÁVÁ `priceCzk`, `durationMinutes` a `serviceNameSnapshot` z původní rezervace.** Přesun je posun existující dohody v čase, ne renegociace. Původní zadání říkalo brát aktuální snapshot — bylo to špatně: posunutí o 15 minut po zdražení ceníku by klientovi tiše zvedlo cenu, na které se dohodl. Když salon chce jinou cenu, zruší a vytvoří novou rezervaci.
28b. **Stavový automat má 11 povolených trojic `from/to/actor`** (9 řádků tabulky). Trojice `CONFIRMED → COMPLETED` (STAFF) tam patří: barber dostříhá a chce „Hotovo" bez předchozího „Přišel". Vyžadovat mezikrok znamená, že se bude přeskakovat a rezervace zůstanou navěky v `CONFIRMED`.
28c. **`Client` nemá `visitCount`, `noShowCount` ani `lastVisitAt`.** Odvozené statistiky se počítají z `Appointment` přes `groupBy` v `src/server/clients/stats.ts`, podpořené indexem `[tenantId, clientId, status]`. Denormalizovaný čítač, který nikdo nespravuje, driftuje — a nepoužívaný čítač je pozvánka, aby do něj někdo začal zapisovat. Dva zdroje pravdy tenhle projekt už jednou bolely (zduplikovaná kaskáda priority pracovní doby, ~100 řádků k refaktoru).

### 5.5 Cache

29. **Cachují se jen hromadně načtené DB vstupy, nikdy výpočet.** `computeSlots` běží vždy fresh — je to čistá funkce v jednotkách milisekund a závisí na `now`. Tím zmizí celý problém s `now` v cache key.
30. **`now` nikdy v cache key**, ani zaokrouhlené.
31. **Invalidace jde přes Prisma extension**, ne ručním `revalidateTag` v akcích. Jedna zapomenutá cesta znamená nabízený obsazený slot a čistý engine to nezachytí.
32. **Queue během transakce, flush po commitu, zahodit při rollbacku.** Invalidace uvnitř transakce dovolí konkurenčnímu čtení naplnit cache starými daty, která pak platí dalších 30 s.
33. **30s TTL je záměrná pojistka**, proto se smí invalidace mimo request kontext (cron, seed) no-opnout. **TTL nesmí přesáhnout 60 s** bez revize této úvahy.

### 5.6 Tokeny a bezpečnost

34. **`publicToken` se vrací VŽDY**, i klientovi bez e-mailu. Ten, kdo rezervaci vytvořil, na něj má nárok — takže bez e-mailu si odkaz uloží sám z potvrzovací obrazovky (kopírovací tlačítko + serverově generovaný QR).
35. **Token jen v cestě, nikdy v query parametru.** Potvrzovací obrazovka je `/r/[token]?new=1`; samostatná potvrzovací adresa nesoucí token neexistuje. `/rezervace/hotovo` je jen retired redirect, který query parametry záměrně zahazuje, aby se z něj token nikdy nepropagoval dál (`src/app/(public)/rezervace/hotovo/page.tsx`). Jeden kanonický route = jedna plocha k zabezpečení.
36. **Na `/r/*` a `/w/*`:** `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex, nofollow`; `rel="noreferrer noopener"` na každém outbound odkazu; analytika a error reporting scrubují token segment.
37. **Žádná externí služba token nedostane** (QR generátory, zkracovače URL). QR se generuje serverově jako SVG.
38. **Žádná registrace, login ani účet ve veřejném flow.** Identita = telefon, autorizace = token.
39. **Rate limit: telefonní z DB COUNT, IP z Upstash.** `@upstash/*` právě proto, že komunikuje přes HTTP a nemá problém s connection poolingem v serverless. `ioredis` ne.
40. **`src/env.ts` hard-failne v produkci** bez Upstash credentials. In-memory limiter existuje jen mimo produkci — na Vercelu se rozpadne na nezávislá počítadla napříč instancemi, což znamená, že limit reálně neexistuje.

### 5.7 Notifikace

41. **Jedna naše odesílací doména pro všechny tenanty.** `From: "Pepa Barber" <rezervace@našedoména>`, `Reply-To: Tenant.email`. Per-tenant domény by vyžadovaly DNS setup u každého tenanta, což je nekompatibilní s onboardingem pod 10 minut. Jméno tenanta patří do display name, **nikdy do local partu** (spam signál).
42. **Doručitelnost je společná.** Jedna hard-bounce adresa, na kterou pošleš dvacetkrát, poškodí i tenanty, kteří s ní nemají nic společného. Proto: **žádný retry na trvalé selhání**, verifikovaný bounce webhook povinný, `Client.emailInvalidAt` / `emailComplainedAt` se respektují.
43. **Dispatcher: SKIP LOCKED claim → COMMIT → odesílání mimo transakci.** Držet transakci přes HTTP call na Resend znamená držet zámek po dobu síťové latence.
44. **Před odesláním re-check stavu rezervace.** Bez toho posíláš připomínky na zrušené termíny — nejčastější stížnost na rezervační systémy vůbec.
45. **Idempotence odesílání:** `resend.emails.send(payload, { idempotencyKey })`, klíč = `NotificationLog.id`, platnost 24 h (ověřeno v dokumentaci Resendu, viz `DECISIONS.md`).
46. **Nikdy nefiltruj frontu podle časového okna běhu cronu.** Dispatcher bere vše s `scheduledFor <= now`, aby se vynechaný běh sám dohnal.
47. **`booking_rescheduled` je jediná šablona s hlasitým selháním.** Protože přesun rotuje token, neodeslaný e-mail znamená, že klient **ztratí přístup ke své rezervaci**. Trvalé selhání → `AuditLog` + alert tenantovi s telefonem klienta. Guard: selhání `tenant_alert` už další alert nevytváří.
48. **Transakční e-maily jsou multipart (HTML + text) povinně.** HTML-only zhoršuje spam skóre a část gateway HTML nezobrazí.
49. **Žádný `List-Unsubscribe`, odhlašovací odkaz ani tracking pixel** v transakčních zprávách. Nejsou to marketingové e-maily. Odhlašovací odkaz v potvrzení znamená, že si klient odhlásí připomínku, na kterou pak nepřijde.
50. **Šablony jsou kód** (React Email), ne DB. Konfigurovatelné šablony jsou v2 (§21.2 SPEC).
51. **`SmsChannel` je stub, který hodí `NotImplementedError`.** Neimplementuj ho. SMS je Fáze 9 a má vlastní kreditní systém, quiet hours a transliteraci diakritiky.

### 5.8 Produkt a UX

52. **Wizard je barber-first**, ne service-first. Klient barbershopu je loajální člověku.
53. **Karty barberů zobrazují DENNÍ dostupnost, nikdy konkrétní čas** („Volno už dnes" / „Nejbližší volno: zítra"). Konkrétní čas počítaný pro nějakou zvolenou službu klient volbou delší služby zruší — bait-and-switch přesně v momentě, kdy jsi ho získal. Upgrade na „nejbližší volno pro nejčastější službu" je možný až se statistikami ve Fázi 8.
54. **Stav wizardu je v URL search params**, nikdy v `localStorage`/`sessionStorage`/cookies. Krok se **odvozuje ze stavu**, ne z `useState<number>`.
55. **`idempotencyKey` nikdy v URL.** Generuje se v paměti při mountu (`useState(() => crypto.randomUUID())`). URL je sdílitelná a nesla by cizí klíč.
56. **Cena je viditelná od kroku 2 do konce.** Nikdy schovaná do posledního kroku.
57. **CTA je konkrétní:** „Rezervovat na pátek 14. 8. v 16:30". Nikdy „Potvrdit".
58. **Veřejná část dark, admin kalendář light.** Šest barevných statusů se v dark režimu nedá rozlišit a barber se do kalendáře kouká osm hodin denně.
59. **Na mobilu žádný admin kalendář** — chronologický seznam dneška s velkými tap targety. Barber drží mobil v jedné ruce a strojek v druhé.
60. **`Tenant.accentColor` se validuje na kontrast** (WCAG AA); nedostatečný → fallback na default + varování.

### 5.9 Scope

61. **Ve v1 NENÍ:** zálohy a platby kartou, SMS, walk-in frontový režim, fakturace tenantům, marketplace, native app, věrnostní program, POS.
62. **Ve v1 JE:** waitlist (Fáze 7).
63. **Nápady mimo scope patří do `docs/BACKLOG.md`**, ne do kódu.

---

## 6. NOSNÉ INVARIANTY — co se rozbije tiše

Pět míst, kde se chyba **neprojeví červeným testem** ani spadlou aplikací. Když se dotýkáš čehokoliv v jejich okolí, ověřuj ručně.

| # | Invariant | Jak se projeví selhání |
|---|---|---|
| 1 | Formátování času s explicitní zónou tenanta | Klient přijde o hodinu vedle. Nikdo to nenahlásí jako bug systému. |
| 2 | `gridOrigin` ukotvený k otevírací době | Špatné slotování jen na DST dnech a jen při granularitě nedělící 60. |
| 3 | Úplnost invalidace cache | Systém nabídne obsazený slot. Čistý engine o cache neví. |
| 4 | Re-check stavu rezervace před odesláním | Připomínky na zrušené termíny. |
| 5 | Bounce handling | Postupná degradace doručitelnosti pro **všechny** tenanty. |

---

## 7. PROTOKOL PRÁCE

Tento projekt jede po fázích a ten režim funguje — drž ho.

1. **Přečti `docs/PHASE-N.md` celý**, než začneš.
2. **Ověř prerequisites §0 proti repozitáři** (ne proti tomu, co se říká v chatu) a **potvrď je jednotlivě**. Cokoliv chybí → **zastav a nahlas, nedoplňuj sám**.
3. **Nepřidávej features mimo scope fáze.** Nápady do `docs/BACKLOG.md`.
4. **Neinstaluj balíček, který není ve whitelistu fáze**, bez dotazu. V otázce uveď, co řeší a jakou má váhu.
5. **Neměň schéma**, pokud to fáze výslovně neautorizuje. Když ti chybí pole, zastav a navrhni.
6. **Definition of done neexistuje bez testů.**
7. **Na konci fáze checkpoint report** ve formátu z §12 daného zadání a **STOP**. Další fázi nezakládej.
8. **Sekce „Nalezené chyby ve specifikaci" a „Co mě znepokojuje" nevyplňuj „nic".** Ve čtyřech fázích z nich vypadlo dvanáct reálných chyb, včetně jedné, která by se projevila až u prvního klienta s netypickou granularitou.
9. **Commity:** Conventional Commits, jeden commit = jedna logická změna.
10. **Když najdeš chybu v specifikaci, řekni to nahlas a navrhni opravu.** Nespravuj to tiše — specifikace se pak opraví a chyba se nevrátí v další fázi.

---

## 8. PRVNÍCH 10 MINUT

Než se dotkneš kódu, udělej tohle a **nahlas výsledek**:

```bash
# 1. Stav repa
git log --oneline -15
git status                      # musí být čistý

# 2. Testy a build
pnpm install
pnpm typecheck && pnpm lint
pnpm test                       # očekávej 139/139
pnpm test:tz                    # tři zóny, identické výsledky
pnpm build

# 3. Migrace vs. živá DB
pnpm prisma migrate status      # musí být synchronní

# 4. Ověř, že EXCLUDE constraint reálně existuje (nevěř migraci)
#    zkus ručně vložit kolidující rezervaci → musí selhat s 23P01
```

Přečti v tomto pořadí: `docs/HANDOFF.md` (tento) → `docs/DECISIONS.md` → `docs/SPEC.md` → `docs/PHASE-5-REPORT.md`.

Pak nahlas: verze dokumentů, počet testů, stav migrací, a **jakýkoliv rozpor**, který jsi našel mezi dokumenty a kódem.

---

## 9. PROSTŘEDÍ

Potřebné env proměnné (viz `.env.example`):

| Proměnná | Poznámka |
|---|---|
| `DATABASE_URL` | **ne-owner role bez `BYPASSRLS`** — aplikační přístup |
| `DIRECT_URL` | owner role — jen migrace |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | v produkci povinné (hard fail) |
| `RESEND_API_KEY` | 🟡 produkční klíč zatím není |
| `RESEND_WEBHOOK_SECRET` | verifikace podpisu (svix) |
| `CRON_SECRET` | ochrana `/api/cron/*` |
| `AUTH_SECRET` | Auth.js |

**Region databáze musí odpovídat regionu deploymentu.** Neshoda se projeví jako plošná latence, kterou nikdo neumí přiřadit k příčině.

---

## 10. CO JE DALŠÍ

**Fáze 6 — Admin.** Osm obrazovek (kalendář, dnes, klienti, služby, tým, waitlist, nastavení, statistiky), drag & drop kalendář, matice oprávnění OWNER/MANAGER/BARBER, mobilní režim pro barbera. **Objemově největší fáze projektu, pravděpodobně 2× Fáze 4.**

Technicky tam není nic tak nebezpečného jako race condition nebo DST, ale je tam desetkrát víc povrchu, kde se dá něco odbýt. **Počítej s dělením na 6a (kalendář + dnes) a 6b (zbytek)** — zadání dostaneš podle toho, jak se rozhodne.

Dvě věci, které Fáze 6 musí dodělat po předchozích fázích:
- `mark-no-shows` cron (SPEC §11) — odložený z Fáze 5, protože potřebuje admin UI, kde se návrh zobrazí. **Označení no-show je vždy lidské rozhodnutí, nikdy automatické.**
- Zobrazení `notification.critical_failure` alertů z `AuditLog` (viz §5.7/47)

**Nezakládej Fázi 6 bez zadání.**
