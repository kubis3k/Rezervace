# CANONICAL

Version: 2026-07-25.3

# BUILD FÁZE 4 — VEŘEJNÝ REZERVAČNÍ WIZARD

> Navazuje na `docs/SPEC.md` (§13, §14) a `docs/PHASE-3.md`. Když si dokumenty odporují, platí tento pro fázi 4 a **řekni mi to nahlas**.
>
> **Riziko se v této fázi mění.** Fáze 2 a 3 rozhodovaly o správnosti — buď to funguje, nebo test zčervená. Fáze 4 rozhoduje o **konverzi**, a tam se selhání neprojeví jako červený test, ale jako klient, který zavřel prohlížeč ve třetím kroku. Nikdo ti to nenahlásí.
>
> Cílová metrika: **rezervace dokončitelná do 30 sekund na mobilu.** Konkurence to má jako marketingové tvrzení, my to máme jako Playwright assert.
>
> **Rozsah:** veřejná část na subdoméně tenanta. **Žádný admin, žádné odesílání notifikací, žádná změna booking logiky z Fáze 3.**

---

## 0. PREREQUISITES

Ověř proti repozitáři. Cokoliv chybí → **zastav a nahlas**:

- [ ] Fáze 3 uzavřená, `race.test.ts` stabilní, projekt zelený
- [ ] `createBooking` vrací `publicToken` **vždy**, i bez `clientEmail`
- [ ] `findAlternatives` vrací 3 sloty s příznakem `isDifferentBarber`
- [ ] `cancelBooking` / `rescheduleBooking` funkční včetně rotace tokenu
- [ ] `resolveAvailability` přijímá `barberIds: string[]` (potřeba pro §3.1)
- [ ] Chybové kódy včetně `INVALID_INPUT`, `CONSENT_REQUIRED`, `NOT_FOUND`
- [ ] Middleware rozpoznává tenanta z hostu (Fáze 1)

**Nové balíčky, které tady instalovat SMÍŠ** (a jen tyto): `@upstash/ratelimit`, `@upstash/redis`, `nanoid` (pokud ještě není), `@playwright/test`, `axe-core` + `@axe-core/playwright`, `lighthouse`, `@next/bundle-analyzer`, `qrcode`. Poslední čtyři jako `devDependencies` s výjimkou `qrcode` (serverová runtime závislost, viz §4). Nic dalšího bez dotazu.

Pozn. k `lighthouse`: pro jednorázové číslo by stačil ruční běh v DevTools, ale metriku chceme opakovatelně napříč fázemi 5–10 jako regresní pojistku, proto CLI. Pokud později budeme chtít vynucené budgety v CI, upgradem je `@lhci/cli` — ne teď.

**Schéma neměň.** Když ti chybí pole, zastav a nahlas.

---

## 1. CO STAVÍŠ

```
src/app/(public)/
  layout.tsx                 dark theme, tenant branding, fonty
  page.tsx                   landing
  rezervace/page.tsx         wizard (4 kroky, stav v URL)
  rezervace/hotovo/page.tsx  potvrzení
  r/[token]/page.tsx         detail rezervace, zrušení, přesun
  gdpr/page.tsx, podminky/page.tsx

src/app/api/public/
  availability/route.ts      GET
  bookings/route.ts          POST
  booking/[token]/route.ts   GET
  booking/[token]/cancel/route.ts       POST
  booking/[token]/reschedule/route.ts   POST

src/components/booking/
  BookingWizard.tsx          orchestrace, drží idempotencyKey
  StepBarber.tsx  StepService.tsx  StepTime.tsx  StepConfirm.tsx
  DayStrip.tsx    TimeGrid.tsx     StickyRecapBar.tsx
  AlternativesPrompt.tsx     zobrazení při SLOT_TAKEN
  ProgressIndicator.tsx

src/lib/format.ts            VŠECHNO formátování času a ceny (§2.3)
src/lib/ics.ts               generování .ics
src/lib/theme.ts             injekce tenant accentColor + kontrola kontrastu
```

---

## 2. TŘI VĚCI, KTERÉ MUSÍŠ VYŘEŠIT SPRÁVNĚ HNED

### 2.1 Stav wizardu patří do URL, ne do storage

```
/rezervace?barber=marek&service=clx123&date=2026-08-14&time=16:30
```

- Každý krok zapisuje do search params přes `router.replace` (ne `push` — jinak zaneřádíš historii a tlačítko zpět v prohlížeči přeskočí celý wizard)
- Reload na kterémkoliv kroku obnoví stav
- URL je sdílitelná („podívej, tady mám termín")
- Krok se **odvozuje** ze stavu, ne z paměti: chybí `barber` → krok 1; má `barber`, chybí `service` → krok 2; atd. Žádný `useState<number>(currentStep)`.

**Zakázáno:** `localStorage`, `sessionStorage`, cookies pro stav wizardu.

### 2.2 `idempotencyKey` NIKDY v URL

Generuj ho v paměti při mountu wizardu:
```ts
const [idempotencyKey] = useState(() => crypto.randomUUID());
```

Proč ne v URL: sdílená URL by nesla cizí klíč a druhý člověk by dostal `BOOKING_IN_PROGRESS` nebo cizí rezervaci.

Reload = nový klíč = nový pokus, což je správné. Dvojklik na CTA = stejný klíč = jedna rezervace. Reload po úspěšném odeslání a znovuodeslání ochrání `SLOT_TAKEN` (slot už je jeho vlastní) — ověř to testem.

### 2.3 Časy se VŽDY zobrazují v timezone tenanta, nikdy prohlížeče

**Toto je nejpravděpodobnější bug celé fáze.** Klient si otevře český barbershop na telefonu s nastavenou zónou Londýn a uvidí všechny termíny o hodinu jinak. Přijde v 16:30 na termín, který má v 15:30. Nic nezčervená.

```ts
// src/lib/format.ts — JEDINÉ místo, kde se formátuje čas
export function formatTime(utc: Date, tz: string): string {
  return new Intl.DateTimeFormat("cs-CZ", {
    hour: "2-digit", minute: "2-digit", timeZone: tz,   // ← POVINNÉ
  }).format(utc);
}
```

**Zakázáno kdekoliv v kódu:** `toLocaleTimeString()` / `toLocaleDateString()` / `toLocaleString()` bez explicitního `timeZone`. Přidej ESLint pravidlo `no-restricted-syntax` na tyto tři metody a povol je jen v `src/lib/format.ts`.

`Intl` je nativní → **na klienta neposílej žádnou date knihovnu.** Luxon ani date-fns-tz nesmí skončit v client bundlu; jsou serverové. Zkontroluj to `@next/bundle-analyzer` a napiš zjištěnou velikost do reportu.

---

## 3. WIZARD — KROK ZA KROKEM

Pořadí je **barber-first**, ne service-first. Klient barbershopu je loajální člověku, ne službě.

### 3.1 Krok 1 — KDO

Karty barberů: fotka, jméno, a **denní** informace o nejbližším volnu:

> **„Volno už dnes"** / **„Nejbližší volno: zítra"** / **„Nejbližší volno: pátek"**

**Záměrně BEZ konkrétního času.** Dostupnost je definovaná pro konkrétní službu, ale službu klient vybírá až v kroku 2 — takže jakýkoliv čas na této kartě je počítaný pro nějakou zvolenou konvenci a klient ho může volbou delší služby zrušit. Karta „dnes 16:30" následovaná zmizením 16:30 po výběru Střih + vousy je bait-and-switch přesně v momentě, kdy jsi klienta získal.

Denní granularita tuhle celou třídu problémů ruší: karta má pomoct **vybrat barbera**, na to je „dnes / zítra / pátek" dost, a žádná volba služby to nerozporuje. Konkrétní čas konvertuje o kus lépe — až budou ve Fázi 8 statistiky, jde to upgradovat na „nejbližší volno pro [nejčastější službu]" a slib bude držet.

Výpočet: **jedním voláním** `resolveAvailability` se všemi `barberIds` a nejkratší aktivní službou, pak pro každého barbera vezmi první den s alespoň jedním slotem. **Necykli přes barbery s jedním voláním na každého** — to je N+1 přes celou dostupnost.

První karta shora: **„Je mi to jedno — nejdřív volný termín"**. Předvybere barbera s nejbližším volným dnem a přeskočí na krok 2.

Tap na kartu = okamžitý přechod. **Žádné tlačítko Další.**

Barber bez volna v horizontu: karta zůstává, ale místo dne má „Momentálně bez volných termínů" a vede na waitlist CTA (jen jako odkaz, waitlist je Fáze 7 — zatím `disabled` se tooltipem „Připravujeme").

### 3.2 Krok 2 — CO

Radio karty služeb: název, délka, **cena**. Ceny a délky per-barber podle výběru z kroku 1 (`ServiceBarber` override).

Popis služby v `<details>`, defaultně sbalený.

**Cena je viditelná od tohoto kroku až do konce.** Nikdy ji neschovávej do posledního kroku — to je nejrychlejší způsob, jak vyrobit abandonment na potvrzení.

### 3.3 Krok 3 — KDY

Nejrizikovější krok — tady je největší odpad.

- **DayStrip:** 7 dní najednou, horizontální swipe, šipky na desktopu. Plné dny šedé s badge „Plno". Fetch 14 dní dopředu, další dávka až na swipe (ne celý horizont najednou).
- **Default:** nejbližší den s volným termínem, **ne dnešek**. Když je dnes plno, nezobrazuj prázdnou mřížku.
- **TimeGrid:** 3 sloupce, sekce **Dopoledne / Odpoledne / Večer** (< 12:00 / 12:00–17:00 / ≥ 17:00).
- **Loading:** skeleton na mřížce, ne fullscreen spinner. Přechod mezi dny nesmí problikávat celou stránku.
- **Plný den:** inline CTA „Chci vědět, až se uvolní" → zatím `disabled` s „Připravujeme" (Fáze 7).
- **Klávesnice:** mřížka navigovatelná šipkami, Enter vybírá. Roving tabindex, ne 40 tabů.

### 3.4 Krok 4 — POTVRZENÍ

**Rekapitulace nahoře, editovatelná** — tap na řádek vrací na příslušný krok se zachovaným stavem.

Pole, v tomto pořadí:
| Pole | Povinné | Detaily |
|---|---|---|
| Jméno | ✅ | `autocomplete="name"` |
| Telefon | ✅ | `type="tel"`, `inputMode="tel"`, `autocomplete="tel"`. Přijmi mezery, `+`, pomlčky — normalizuje server. |
| E-mail | ❌ | `type="email"`, `autocomplete="email"`. Pod polem vysvětlení: „Pošleme potvrzení a připomínku. Bez e-mailu dostaneš odkaz na správu rezervace jen tady na obrazovce." |
| Poznámka | ❌ | `<details>`, sbalená |

- **Politika rušení plným textem**, ne odkazem. Klient ji musí vidět, ne si ji najít.
- **Checkbox souhlasu** se zpracováním údajů. Neodeslaný → `CONSENT_REQUIRED`, podbarvi checkbox, ne formulář.
- **Inline validace na `blur`**, ne na každý stisk klávesy. Chybové zprávy konkrétní („Telefon musí mít 9 číslic"), ne „Neplatná hodnota".
- **CTA konkrétní:** `Rezervovat na pátek 14. 8. v 16:30`. Nikdy „Potvrdit" ani „Odeslat".
- Po submitu CTA `disabled` + spinner v tlačítku. Dvojklik nesmí vytvořit druhý request (nad rámec idempotence).

### 3.5 Sticky recap bar (mobil)

Fixovaný dole: `barber · služba · cena` + primární CTA.

**Dvě věci, na kterých to padá:**
1. Bar překrývá obsah → scrollovací kontejner potřebuje `padding-bottom` rovné výšce baru.
2. iOS home bar sežere tlačítko → `padding-bottom: env(safe-area-inset-bottom)` a `viewport-fit=cover` v meta tagu. **Otestuj na 390×844 s simulovaným safe-area insetem.**

### 3.6 Slot není k dispozici — konverzně nejdůležitější chybový stav

**Dva kódy, jedno UI.** Fáze 3 kontroluje dostupnost MIMO transakci, takže:
- `SLOT_INVALID` — běžný případ, slot mezitím někdo obsadil a commitnul (nebo je cache 30 s stará). **Tohle je častější cesta.**
- `SLOT_TAKEN` — úzký write race, `23P01` z EXCLUDE constraintu.

**Oba kódy zachovej v API** (frekvence `SLOT_TAKEN` měří skutečnou contention, `SLOT_INVALID` měří zastaralost cache — to je diagnostika, kterou nechceš zahodit), ale **UI je zpracuje identicky**. Oba vracejí alternativy.

Klient je rozhodnutý, dostal „obsazeno" a je o klik od odchodu:

- Zobraz 3 alternativy z `findAlternatives` jako **tappable chipy** s časem a dnem
- Alternativy s `isDifferentBarber: true` vizuálně odliš a označ jménem („s Tomášem")
- Tap na chip = okamžitý resubmit na nový čas se **stejným** `idempotencyKey` (backend ho po business chybě uvolnil — §4 Fáze 3)
- Text: „Někdo byl rychlejší. Tyhle termíny jsou volné teď:" — ne „Chyba: slot je obsazený"
- **Nikdy nerozlišuj oba kódy textem pro klienta.** Rozdíl je interní.

---

## 4. POTVRZOVACÍ OBRAZOVKA = `/r/[token]?new=1`

**Samostatná potvrzovací adresa mimo `/r/[token]` NEEXISTUJE.** Historický vstup
smí pouze bezpečně zahodit query a přesměrovat do wizardu.

Důvod je bezpečnostní: token předávaný query parametrem uniká celou URL přes `Referer` při každém outbound requestu z té stránky (odkaz na mapy, `tel:` link, externí font, analytický beacon), Sentry standardně loguje URL, a kdyby se token dostal do sitemapy nebo ho někdo nasdílel, Google ho zaindexuje. Jeden kanonický route znamená jednu plochu k zabezpečení — a doplnění e-mailu, kopírovací odkaz i `.ics` patří tam, kde rezervace žije.

`?new=1` přepne rámování na „Rezervace potvrzena" místo běžného detailu.

### 4.1 Povinné hardening hlavičky na `/r/*`

```
Referrer-Policy: no-referrer
X-Robots-Tag: noindex, nofollow
```

Plus:
- `rel="noreferrer noopener"` na **každém** outbound odkazu z těchto stránek (mapy, sociální sítě, cokoliv)
- Analytika a error reporting **nesmí zachytávat cestu `/r/*`** — scrubuj token segment před odesláním
- Token nikdy nelogovat do serverových logů v plné podobě

### 4.2 Obsah

Musí odpovědět na „co teď?", jinak roste podíl nedorazivších.

**Vždy:**
- Termín velkým čitelným textem: den, datum, čas, barber, služba, cena
- Adresa + odkaz na mapy, telefon na salon jako `tel:` link
- Tlačítko **Přidat do kalendáře** (`.ics`, §5)
- Co bude následovat: „Potvrzení přijde e-mailem, den předem připomínka."
- Do kdy lze přesunout/zrušit

**Klient BEZ e-mailu — tady se rozhoduje, jestli má vůbec self-service:**
- Věta na rovinu: „Potvrzení ti nepřijde, e-mail jsi nezadal."
- **Kopírovatelný odkaz na tuto stránku** s tlačítkem Kopírovat a QR kódem. Tohle je jediná cesta, jak se ke své rezervaci vrátí.
  - QR generuj **serverově jako SVG** (`qrcode.toString(url, { type: 'svg' })`) — stránka je server komponenta a token už zná. Klientský canvas nepoužívej, přidal by JS do bundlu.
  - **Nikdy** negeneruj QR externí službou. Rezervační token je autorizace; poslat ho třetí straně kvůli obrázku je nepřijatelné.
- Jedno pole **„Doplnit e-mail"** s tlačítkem — poslední moment, kdy klient ještě neodešel. Doplnění updatuje `Client.email` a překlopí `NotificationLog` řádky ze `SKIPPED`/`NO_RECIPIENT` na `QUEUED`. Odesílání řeší Fáze 5, tady jen měníš stav fronty.

---

## 5. `.ics`

`GET /api/public/booking/[token]/ics` → `text/calendar`.

- `DTSTART`/`DTEND` v UTC (`...Z`), `SUMMARY` = služba + barber, `LOCATION` = adresa salonu, `DESCRIPTION` s odkazem na `/r/[token]`, `UID` = appointmentId + doména
- `ORGANIZER` = e-mail salonu
- **Escapuj** `,` `;` `\` a nové řádky v textových polích, jinak si polovina kalendářů soubor nenačte
- Řádky lámej na 75 oktetů (RFC 5545) — nepiš to ručně, ověř výstup validátorem

---

## 6. `/r/[token]`

Bez loginu. Token je jediná autorizace.

- Neexistující / cizí token → **generické 404**, nikdy „patří jinému salonu"
- Zobraz detail + politiku
- **Zrušit:** povoleno, když `now < startsAt − cancelDeadlineHours` a `allowClientCancel`. Po deadlinu **nezobrazuj mrtvé tlačítko** — ukaž telefon na salon jako primární akci a vysvětlení „Zrušení online je možné do 4 hodin před termínem."
- **Přesunout:** znovupoužij krok 3 (a volitelně 1) wizardu. Po úspěchu **nový token** — starý přestane fungovat okamžitě, takže obrazovka MUSÍ nový odkaz zobrazit a nabídnout ke zkopírování (nejen se spolehnout na e-mail).
- Zrušená rezervace: zobraz stav a CTA „Rezervovat nový termín"
- Rezervace v minulosti: zobraz jako historii, žádné akce

---

## 7. VZHLED

Aplikuj tokeny z `docs/SPEC.md` §14.1. Veřejná část **dark**.

- `Tenant.accentColor` injektuj jako CSS var na `<html>`. **Zkontroluj kontrast** vůči `--color-base` (WCAG AA, ratio ≥ 4.5:1 pro text, ≥ 3:1 pro velké prvky). Nedostatečný → použij `--color-accent` default a zaloguj varování (v adminu se zobrazí ve Fázi 6).
- `--font-display` **jen** na H1/H2. Nikdy do formulářů ani body textu.
- Animace ≤ 200 ms. Respektuj `prefers-reduced-motion`.
- Min. tap target **44×44 px** všude.
- Fonty: `next/font` s `display: swap`, subset `latin-ext` (potřebuješ ěščřžýáíé).

---

## 8. VEŘEJNÉ API

Každý handler: Zod parse → tenant kontext → volání service z Fáze 3 → typovaná response. **Žádná business logika v handleru.**

| Endpoint | Cache | Rate limit |
|---|---|---|
| `GET /api/public/availability` | `revalidate: 30` + tagy z Fáze 3 | 60/min/IP |
| `POST /api/public/bookings` | ne | 10/min/IP + 3/24h/telefon (DB) |
| `GET /api/public/booking/[token]` | ne | 30/min/IP |
| `POST .../cancel`, `.../reschedule` | ne | 10/min/IP |

**Rate limiting teď doopravdy:** `@upstash/ratelimit` + `@upstash/redis` (HTTP, žádný connection pooling — proto právě tyhle a ne `ioredis`).

**Env gate je povinný, warning nestačí.** Přidej `src/env.ts` se Zod validací, importovaný při bootu: v produkci (`VERCEL_ENV === "production") chybějící Upstash proměnné → **hard fail**, ne fallback. In-memory limiter smí existovat výhradně mimo produkci. Hlasitý warning nikoho nezastaví a na více Vercel instancích by se limiter rozpadl na nezávislá počítadla, což znamená, že limit reálně neexistuje.

Chybové kódy mapuj na HTTP podle `docs/PHASE-3.md` §2.1. **Nikdy neprosákne surová Prisma nebo Postgres chyba.**

---

## 9. VÝKON A PŘÍSTUPNOST

Cíle na `/rezervace`, mobil, Lighthouse:
- **Performance ≥ 90**, **Accessibility ≥ 95**
- **LCP < 2,0 s při throttlingu Slow 4G**, CLS < 0,05 (sticky bar je nejčastější příčina CLS — rezervuj mu místo od začátku). **Tohle jsou závazné metriky.**
- First Load JS na `/rezervace` **pod 140 kB**. Je to jen strop proti zanesení bundlu (nikdo neposílá lodash na klienta), ne cíl — Next.js framework chunk sám zabere kolem 90 kB, takže původní limit 120 kB dával aplikačnímu kódu nerealisticky málo místa. Napiš skutečnou hodnotu do reportu.

Přístupnost konkrétně:
- Při přechodu kroku přesuň focus na heading kroku (`tabIndex={-1}` + `.focus()`)
- Chyby v `aria-live="polite"` regionu
- TimeGrid: `role="radiogroup"`, roving tabindex
- Každý input má `<label>`, ne jen placeholder
- Kontrast ověř `axe` scanem, ne okem

---

## 10. TESTY

### Playwright E2E (povinné)
1. **Plný wizard, 390×844** → potvrzení. **Změř trvání a assertuj < 30 s** včetně network idle.
2. **Zrušení přes `/r/[token]`** → slot se objeví zpátky v `/api/public/availability`.
3. **Cizí timezone:** kontext s `timezoneId: "America/New_York"` → zobrazené časy odpovídají **Europe/Prague**. Tenhle test odhalí bug z §2.3, který jinak nikdo nenajde.
4. **Bez e-mailu:** wizard bez e-mailu → potvrzovací obrazovka obsahuje kopírovatelný odkaz → zrušení tímto odkazem funguje.
5. **Slot obsazen mezi krokem 3 a 4:** zaber slot z druhého kontextu → zobrazí se 3 tappable alternativy → tap na první dokončí rezervaci. **Test musí projít pro `SLOT_INVALID` i `SLOT_TAKEN`** — běžnou cestou je první z nich (kontrola běží mimo transakci), druhý vzniká jen v úzkém write race.
6. **Reload na kroku 3** → stav z URL obnoven (barber, služba, den).
7. **Přesun** → nový token zobrazen na obrazovce, starý vrací 404.
8. **`axe` scan na všech 4 krocích + potvrzení** → 0 serious/critical violations.
9. **Hardening `/r/*`:** response nese `Referrer-Policy: no-referrer` a `X-Robots-Tag: noindex, nofollow`; každý outbound odkaz na stránce má `rel` obsahující `noreferrer`.
10. **Karta barbera nezobrazuje konkrétní čas** — jen den („dnes" / „zítra" / název dne). Regresní test na §3.1.

### Unit / komponentní
- `formatTime` / `formatDate` / `formatPrice`: stejný UTC vstup + různé zóny prohlížeče → výstup vždy podle zóny tenanta
- `ics.ts`: escapování `,` `;` `\`, lámání řádků na 75 oktetů, validní výstup
- Odvození kroku ze search params: všech 5 kombinací (prázdno → 1, atd.)
- Kontrast: `accentColor` s nedostatečným ratiem → fallback + warning
- Sticky bar: na 390×844 se safe-area insetem CTA není překryté

---

## 11. ZAKÁZÁNO

1. **`localStorage` / `sessionStorage` / cookies** pro stav wizardu. Stav je v URL.
2. **`idempotencyKey` v URL** nebo v jakémkoliv persistentním úložišti.
3. **`toLocaleTimeString` / `toLocaleDateString` / `toLocaleString` bez `timeZone`** kdekoliv mimo `src/lib/format.ts`. Vynuť ESLintem.
4. **Luxon, date-fns-tz nebo moment v client bundlu.** Na klientovi jen nativní `Intl`.
5. **Jakákoliv registrace, login nebo účet** ve veřejném flow.
6. **Výpočet ceny, délky nebo dostupnosti na klientovi.** Klient posílá ID a čas, nic víc.
7. **Fullscreen spinner** mezi kroky wizardu. Skeleton na měnící se části.
8. **`router.push` při změně kroku.** Jen `replace`.
9. **Změna čehokoliv v `src/server/booking/`.** Fáze 3 je hotová. Když ti chybí funkce, zastav a nahlas.
10. **Waitlist logika.** Jen `disabled` CTA s „Připravujeme".
11. **Admin UI, cokoliv za loginem.**
12. **Skrytí ceny** do posledního kroku.

---

## 12. DELIVERABLES

- [ ] Soubory z §1
- [ ] 8 Playwright scénářů zelených, spusť je **3× po sobě** (E2E jsou nejčastěji flaky)
- [ ] Unit testy z §10
- [ ] Lighthouse report: Performance a Accessibility, mobil, `/rezervace`
- [ ] Velikost client bundlu `/rezervace` z `@next/bundle-analyzer`
- [ ] `pnpm typecheck && pnpm lint && pnpm test` čisté
- [ ] `docs/DECISIONS.md` doplněný
- [ ] Screenshot všech 4 kroků + potvrzení na 390×844 do `docs/screens/`

## 13. CHECKPOINT REPORT

```
FÁZE 4 — HOTOVO

Testy:            X/Y (celý projekt X/Y)
Playwright:       3/3 běhy stabilní
Doba rezervace:   N s (limit 30)
Lighthouse:       Perf N / A11y N  (limit 90 / 95)
Client bundle:    N kB First Load JS na /rezervace (strop 140)
LCP / CLS:        N s při Slow 4G / N   (limit 2,0 s / 0,05)

Rozhodnutí mimo specifikaci:
  1. ...

Nalezené chyby ve specifikaci:
  1. ...

Co mě znepokojuje:
  1. ...
```

Poslední dvě sekce nevyplňuj „nic". V předchozích třech fázích jsi v zadání našel devět chyb, z toho tři vážné. Tahle specifikace je první, kde je hodně UI detailů a málo testovatelných invariantů — pravděpodobnost chyby je vyšší, ne nižší.
