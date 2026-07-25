# CANONICAL

Version: 2026-07-25.1

# BUILD FÁZE 5 — NOTIFIKACE A SCHEDULER

> Navazuje na `docs/SPEC.md` (§10, §11) a fáze 3–4. Když si dokumenty odporují, platí tento pro fázi 5 a **řekni mi to nahlas**.
>
> **Riziko této fáze není v kódu, ale v doručitelnosti.** Potvrzení, které skončí ve spamu, je funkčně totožné s neodeslaným potvrzením — a testy budou zelené. Navíc jsme multi-tenant na **společné odesílací domény**, takže špatná data jednoho tenanta poškodí reputaci všem ostatním. To je jediná fáze, kde chyba jednoho zákazníka bolí ostatní zákazníky.
>
> **Rozsah:** notifikační vrstva, šablony, dispatcher, cron joby. **Žádný admin, žádné SMS, žádná waitlist logika** (šablony ano, spouštěče ne).

---

## 0. PREREQUISITES

Ověř proti repozitáři. Cokoliv chybí → **zastav a nahlas**:

- [ ] Fáze 4 uzavřená, 125/125, 10/10 Playwright
- [ ] `NotificationLog` se `status`, `template`, `scheduledFor`, unique `(appointmentId, template)`
- [ ] Fáze 3 zapisuje řádky se `QUEUED`, `SKIPPED`/`NO_RECIPIENT`, `SKIPPED`/`SCHEDULE_IN_PAST`
- [ ] Fáze 4 umí překlopit `SKIPPED`/`NO_RECIPIENT` → `QUEUED` po doplnění e-mailu
- [ ] `src/lib/format.ts` je jediné místo formátování času a ESLint to vynucuje
- [ ] `src/env.ts` se Zod validací a hard failem v produkci
- [ ] `purge-idempotency` cron z Fáze 3 běží

**Balíčky, které smíš instalovat** (a jen tyto): `resend`, `@react-email/components`, `@react-email/render`, `svix` (verifikace webhooků). Nic dalšího bez dotazu.

**Schéma měnit MŮŽEŠ** — potřebuješ změny z §2.3. Jiné ne.

---

## 1. CO STAVÍŠ

```
src/lib/notifications/
  types.ts                 NotificationChannel, OutboundMessage
  NotificationService.ts   dispatch(template, context) → výběr kanálu
  channels/
    EmailChannel.ts        Resend
    SmsChannel.ts          throw NotImplementedError — NEIMPLEMENTUJ
  templates/
    index.ts               registry: key → { component, subject, textFallback }
    BookingConfirmed.tsx  Reminder24h.tsx  Reminder2h.tsx
    CancelledByClient.tsx CancelledBySalon.tsx  Rescheduled.tsx
    WaitlistOffer.tsx     WaitlistExpired.tsx
    TenantAlert.tsx        interní alert pro tenanta (§4)
    _layout.tsx            společný rámec, branding tenanta
  dispatcher.ts            claim → send → mark
  backoff.ts               transient vs permanent, exponenciální odklad

src/app/api/cron/
  dispatch-notifications/route.ts
  purge-notifications/route.ts
src/app/api/webhooks/resend/route.ts

src/server/notifications/
  markCriticalFailure.ts   §4
```

---

## 2. ARCHITEKTURA

### 2.1 Kanál

```ts
export interface NotificationChannel {
  readonly type: NotificationChannelType;
  send(msg: OutboundMessage): Promise<{ providerId: string }>;
}

export type OutboundMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;              // POVINNÉ, ne volitelné — viz §3.4
  replyTo?: string;
  fromName: string;
  idempotencyKey: string;    // = NotificationLog.id
  headers?: Record<string, string>;
};
```

`SmsChannel` **napiš jako stub, který hodí `NotImplementedError`.** Neimplementuj ho, ani „jen aby to bylo". Je to Fáze 9 (§21.1) a má vlastní kreditní systém, quiet hours i transliteraci diakritiky.

### 2.2 Odesílací identita — rozhodnutí, které určuje doručitelnost

**Per-tenant vlastní domény ve v1 NEDĚLÁME.** Každý tenant by musel nastavit SPF/DKIM ve svém DNS, což je nekompatibilní s cílem „onboarding pod 10 minut".

```
From:     "Pepa Barber" <rezervace@<našedomena>>
Reply-To: pepa@pepabarber.cz          ← Tenant.email
```

- Doručitelnost jede na **naší** verifikované doméně: SPF, DKIM, DMARC nastavené jednou, správně, u nás
- Jméno tenanta jde do **display name**, nikdy do local partu (`pepa-barber@...` je spam signál)
- `Reply-To` míří na tenanta, takže odpověď klienta dojde tomu, komu má
- Vlastní domény tenanta jsou budoucí prémiová funkce, ne v1

**Do `docs/DECISIONS.md`** zapiš, že DMARC alignment funguje právě proto, že `From` je naše doména.

### 2.3 Změny schématu (autorizované, jiné ne)

```prisma
enum NotificationStatus {
  QUEUED
  SENDING        // NOVÉ — claimnuto dispatcherem
  SENT
  DELIVERED      // NOVÉ — z webhooku
  BOUNCED        // NOVÉ — hard bounce
  COMPLAINED     // NOVÉ — označeno jako spam
  FAILED
  SKIPPED
}
```

`NotificationLog` doplň:
```prisma
  attemptCount  Int       @default(0)
  nextAttemptAt DateTime?
  claimedAt     DateTime?
  @@index([status, nextAttemptAt])
```

`Client` doplň:
```prisma
  emailInvalidAt    DateTime?   // hard bounce
  emailComplainedAt DateTime?   // spam complaint → NIKDY víc neposílat
```

Migrace `add_notification_delivery_tracking`.

---

## 3. ŠABLONY

Osm šablon ze SPEC §10 plus `tenant_alert`. **`waitlist_offer` a `waitlist_expired` postav teď** — spouštěče přijdou ve Fázi 7, ale vracet se kvůli dvěma šablonám je zbytečné.

### 3.1 Obsah — každý e-mail musí obsahovat

| Prvek | Proč |
|---|---|
| Co, kdy, kde, s kým, cena | Klient si to nepamatuje. Bez toho volá salonu. |
| Adresa + odkaz na mapy | Nejčastější dotaz do salonu je „kde to je" |
| Telefon salonu jako `tel:` | Druhý nejčastější |
| Tlačítko **Přesunout / Zrušit** → `/r/[token]` | Bez toho klient neruší, jen nepřijde |
| Politika rušení **textem** | Do kdy to jde. Ne odkazem. |
| Datum a čas v timezone tenanta | §3.3 |

### 3.2 Předměty — konkrétní, ne obecné

| Šablona | Předmět |
|---|---|
| `booking_confirmed` | `Potvrzeno: pátek 14. 8. v 16:30 — Pepa Barber` |
| `reminder_24h` | `Zítra v 16:30 u Marka` |
| `reminder_2h` | `Za 2 hodiny — 16:30, Pepa Barber` |
| `booking_cancelled_by_client` | `Zrušeno: pátek 14. 8. v 16:30` |
| `booking_cancelled_by_salon` | `Váš termín 14. 8. byl zrušen` |
| `booking_rescheduled` | `Nový termín: pondělí 17. 8. v 15:00` |

Nikdy „Potvrzení rezervace" ani „Informace o vaší rezervaci". Předmět musí nést datum a čas, aby ho klient našel v inboxu za tři dny.

### 3.3 Časy v timezone tenanta — stejné pravidlo jako Fáze 4

Šablony se renderují **serverově**, kde `toLocaleString()` bez zóny vrátí **UTC**, ne prohlížečovou zónu. Takže stejný bug, jiný projev: e-mail pošle čas o dvě hodiny dřív.

Používej výhradně `src/lib/format.ts`. ESLint pravidlo z Fáze 4 musí platit i na `src/lib/notifications/`.

### 3.4 Plain-text varianta je povinná

Každý e-mail odchází jako **multipart** (HTML + text). Není to nice-to-have:
- HTML-only zprávy dostávají výrazně horší spam skóre
- část klientů (a firemní gateway) HTML nezobrazí

Text generuj explicitně, ne automatickým strip-tags — potřebuješ v něm URL vypsané v plné podobě, ne skryté v `href`.

### 3.5 Co do transakčních e-mailů NEPATŘÍ

- **`List-Unsubscribe` a odhlašovací odkaz.** Tohle jsou transakční zprávy ke konkrétní rezervaci, ne marketing. Odhlašovací odkaz v potvrzení rezervace je matoucí a v důsledku znamená, že si klient odhlásí připomínku, na kterou pak nepřijde. Marketing ve v1 neděláme vůbec.
- Sledovací pixely, remarketingové skripty
- Cokoliv, co není o tomto termínu

---

## 4. `booking_rescheduled` JE VÝJIMKA — hlasité selhání

**Kontext:** přesun rotuje `publicToken` (rozhodnutí z Fáze 3). Starý token okamžitě přestane fungovat. Když `booking_rescheduled` neodejde, klient **ztratí přístup ke své rezervaci** — nemůže ji zrušit ani přesunout a salon o tom neví.

U všech ostatních šablon je trvalé selhání komunikační problém. Tady je funkční.

**Proto při trvalém selhání (`FAILED`) šablony `booking_rescheduled`:**

1. `AuditLog` s action `notification.critical_failure`
2. Log na `error` úrovni s `appointmentId` a důvodem
3. **Alert tenantovi** — nový `NotificationLog` řádek se šablonou `tenant_alert`, adresovaný na `Tenant.email`, s obsahem: klient, termín, telefon klienta, a instrukce „zavolejte klientovi a předejte nový odkaz"
4. Příznak, který ve Fázi 6 zobrazí admin (stačí `AuditLog` query, nový model nezakládej)

**Guard proti smyčce:** selhání šablony `tenant_alert` už další alert **nevytváří.** Jen error log. Bez toho si vyrobíš nekonečnou frontu.

---

## 5. DISPATCHER

Nejnáchylnější místo na duplikáty a na odesílání zrušených termínů.

```
POST /api/cron/dispatch-notifications   (každých 5 min, CRON_SECRET)

── CLAIM (v transakci) ────────────────────────────────
1. SELECT ... FOR UPDATE SKIP LOCKED LIMIT 50
   WHERE status = 'QUEUED'
     AND (scheduledFor <= now)
     AND (nextAttemptAt IS NULL OR nextAttemptAt <= now)
   ORDER BY scheduledFor ASC
2. UPDATE status = 'SENDING', claimedAt = now, attemptCount += 1
3. COMMIT   ← transakce končí PŘED odesíláním

── PRO KAŽDÝ ŘÁDEK (mimo transakci) ──────────────────
4. RE-CHECK STAVU REZERVACE. Když appointment.status není
   v (CONFIRMED, ARRIVED, COMPLETED) → status = 'SKIPPED',
   errorMessage = 'APPOINTMENT_CANCELLED'. NEODESÍLEJ.
   ← BEZ TOHOTO posíláš připomínky na zrušené termíny.
     Je to nejčastější stížnost na rezervační systémy vůbec.

5. Když client.emailComplainedAt != null → SKIPPED / 'COMPLAINED'
   Když client.emailInvalidAt != null   → SKIPPED / 'EMAIL_INVALID'

6. Připomínka, jejíž termín už začal → SKIPPED / 'SCHEDULE_IN_PAST'
   (může nastat po překlopení z NO_RECIPIENT ve Fázi 4)

7. Render šablony → send přes EmailChannel
   s idempotency key = NotificationLog.id

8. Úspěch → status = 'SENT', providerId, sentAt
   Selhání → §6
```

### 5.1 Proč se odesílá mimo transakci

Držet transakci otevřenou během HTTP callu na Resend znamená držet DB spojení a zámek po dobu síťové latence. Při 50 řádcích a 300 ms na volání je to 15 sekund držené transakce. `SKIP LOCKED` claim tenhle problém řeší tím, že zámek trvá milisekundy.

### 5.2 Pád mezi odesláním a zápisem `SENT`

Když proces umře po odeslání a před `UPDATE status = 'SENT'`, řádek zůstane v `SENDING`. Musí se zotavit, ale nesmí poslat duplikát.

- Řádek v `SENDING` starší než **15 minut** je znovu claimovatelný
- **Idempotency key na straně provozovatele je jediná skutečná ochrana.** Používej `NotificationLog.id` jako idempotency key při odesílání. **Ověř v aktuální dokumentaci Resendu, jak se hlavička jmenuje a jak dlouho platí** — nespoléhej na to, co si pamatuješ, a napiš zjištění do `docs/DECISIONS.md`.
- Pokud by provozovatel idempotenci nepodporoval, zaloguj to jako známé riziko duplikátu při crashi a **nepokoušej se to obejít vlastní heuristikou** — tichý duplikát je lepší než tichá ztráta.

### 5.3 Vercel Cron je at-least-once a může vynechat

- **Ověř `CRON_SECRET`** v hlavičce, jinak ti kdokoliv spustí frontu
- Dvě paralelní spuštění nesmí kolidovat — řeší `SKIP LOCKED`
- Vynechaný běh se sám dohoní: dispatcher bere vše, co má `scheduledFor <= now`, ne jen „to, co mělo odejít v tomto okně". **Nikdy nefiltruj podle časového okna běhu.**

---

## 6. SELHÁNÍ — TRANSIENTNÍ VS TRVALÉ

Rozlišení je zásadní: opakované posílání na neexistující adresu ničí reputaci domény, a ta je **společná pro všechny tenanty**.

| Typ | Příklady | Reakce |
|---|---|---|
| **Trvalé** | neplatná adresa, hard bounce, 4xx validační chyba od API | `FAILED` okamžitě, **žádný retry**, `Client.emailInvalidAt = now` |
| **Transientní** | 5xx, timeout, 429 rate limit, síťová chyba | retry s exponenciálním odkladem |

Backoff: **1 min → 5 min → 25 min, max 3 pokusy**, pak `FAILED`. Přidej jitter ±20 %, ať se retry nesesypou do jedné sekundy.

`429` respektuj `Retry-After`, když ho provozovatel pošle.

---

## 7. WEBHOOK NA DORUČENKY

`POST /api/webhooks/resend`

- **Verifikuj podpis** (`svix`). Neverifikovaný request zahoď s 401 a zaloguj. Bez verifikace ti kdokoliv označí libovolný řádek jako doručený.
- Mapování: `delivered` → `DELIVERED`; `bounced` (hard) → `BOUNCED` + `Client.emailInvalidAt`; `complained` → `COMPLAINED` + `Client.emailComplainedAt`
- **Soft bounce neoznačuj jako `emailInvalidAt`** — dočasná nedostupnost mailboxu není neplatná adresa
- Webhook je idempotentní: stejná událost dvakrát nesmí nic rozbít. Řaď podle typu, ne podle času doručení.
- Webhook běží **mimo tenant kontext** — tenanta odvoď z `NotificationLog`, ne z hostu

**Proč to není volitelné:** jedna hard-bounce adresa, na kterou posíláš dvacetkrát, poškodí doručitelnost i tenantům, kteří s ní nemají nic společného. Multi-tenant na společné doméně znamená společnou reputaci.

---

## 8. CRON JOBY

| Job | Frekvence | Co dělá |
|---|---|---|
| `dispatch-notifications` | 5 min | §5 |
| `purge-notifications` | denně 03:30 | `DELETE` řádky starší než 90 dní ve stavech `SENT`/`DELIVERED`/`SKIPPED`. `FAILED`, `BOUNCED`, `COMPLAINED` **nechávej** — jsou to provozní data. |
| `purge-idempotency` | denně | z Fáze 3, nemodifikuj |

**`mark-no-shows` ze SPEC §11 v této fázi NEDĚLEJ** — potřebuje admin UI, kde se návrh zobrazí, a to je Fáze 6.

Všechny joby: idempotentní, bezpečné při paralelním běhu, `CRON_SECRET`, a v komentáři explicitně uvedeno, že neinvalidují cache dostupnosti (žádný z nich do modelů ovlivňujících dostupnost nezapisuje — pravidlo z Fáze 3 §5.2).

---

## 9. TESTY

### Unit
- `backoff.ts`: klasifikace trvalé vs transientní pro 8 typů chyb; sekvence odkladů 1/5/25 min; jitter v rozsahu; `Retry-After` má přednost
- Render všech 9 šablon: obsahují všechny prvky z §3.1, časy v zóně tenanta, plain-text varianta neprázdná a obsahuje URL v plné podobě
- `format` v šablonách: stejný UTC vstup, dva tenanti s různou zónou → různý zobrazený čas
- Šablony **neobsahují** `List-Unsubscribe` ani tracking pixel

### Integrační
- **Idempotence dispatcheru:** dvojí paralelní běh cronu → každý řádek odeslán **přesně jednou** (mock kanálu s počítadlem)
- **Zrušený termín:** rezervace zrušená po zařazení připomínky → připomínka `SKIPPED`/`APPOINTMENT_CANCELLED`, **kanál nezavolán**
- **Přesun:** stará rezervace zrušena, nová má vlastní připomínky → staré se neodešlou, nové ano
- **`SENDING` recovery:** řádek uměle zaseknutý v `SENDING` 20 minut → znovu claimnut; mladší než 15 min → neclaimnut
- **Trvalé selhání:** hard bounce → `FAILED`, `attemptCount = 1`, žádný retry, `Client.emailInvalidAt` nastaveno
- **Transientní selhání:** 503 → retry naplánován, `nextAttemptAt` v budoucnosti, po 3 pokusech `FAILED`
- **Bounced klient:** `emailInvalidAt` nastaveno → další notifikace `SKIPPED`, kanál nezavolán
- **`booking_rescheduled` critical failure:** trvalé selhání → `AuditLog` záznam + `tenant_alert` řádek adresovaný na `Tenant.email`
- **Guard proti smyčce:** selhání `tenant_alert` **nevytvoří** další `tenant_alert`
- **Doplnění e-mailu (Fáze 4):** `SKIPPED`/`NO_RECIPIENT` → `QUEUED` → `booking_confirmed` se odešle, ale `reminder_2h` s časem v minulosti se `SKIPNE`
- **Webhook:** neplatný podpis → 401 a žádná změna; platný `bounced` → `BOUNCED` + `emailInvalidAt`; stejná událost dvakrát → idempotentní
- **Tenant izolace:** dispatcher tenanta A nikdy nenačte řádek tenanta B (i s vypnutým Prisma extensionem — RLS)

### Ruční kontrola doručitelnosti (do reportu, ne test)
- Pošli `booking_confirmed` na Gmail, Outlook a Seznam.cz. **Napiš do reportu, kde skončil** (inbox / promo / spam).
- Ověř SPF, DKIM a DMARC záznam pro odesílací domény a napiš stav.

---

## 10. ZAKÁZÁNO

1. **Implementovat `SmsChannel`.** Stub, který hodí `NotImplementedError`. Fáze 9.
2. **Odesílat uvnitř DB transakce.**
3. **Filtrovat frontu podle časového okna běhu cronu** — vynechaný běh by se nikdy nedohnal.
4. **Retry na trvalé selhání.** Ničí reputaci společné domény.
5. **Odeslat bez re-checku stavu rezervace.**
6. **`toLocaleString` bez `timeZone`** kdekoliv, včetně šablon.
7. **HTML-only e-maily.** Vždy multipart.
8. **`List-Unsubscribe`, odhlašovací odkazy, tracking pixely** v transakčních zprávách.
9. **Per-tenant odesílací domény.** V1 jedna naše, `Reply-To` na tenanta.
10. **`NotificationTemplate` model / šablony v DB.** V1 jsou šablony kód. Konfigurovatelné šablony jsou v2 (§21.2).
11. **Webhook bez verifikace podpisu.**
12. **Admin UI, `mark-no-shows`, waitlist spouštěče.**
13. **Změna čehokoliv v `src/server/booking/` a `src/lib/availability/`.**

---

## 11. DELIVERABLES

- [ ] Soubory z §1
- [ ] Migrace `add_notification_delivery_tracking`
- [ ] Všechny testy z §9 zelené
- [ ] Ruční kontrola doručitelnosti na 3 poskytovatele, výsledek v reportu
- [ ] SPF / DKIM / DMARC stav v reportu
- [ ] Náhledy všech 9 šablon jako HTML do `docs/emails/` (React Email preview export)
- [ ] `pnpm typecheck && pnpm lint && pnpm test` čisté
- [ ] `docs/DECISIONS.md`: odesílací identita, idempotency mechanismus Resendu, backoff parametry

## 12. CHECKPOINT REPORT

```
FÁZE 5 — HOTOVO

Testy:            X/Y (celý projekt X/Y)
Doručitelnost:    Gmail ___ / Outlook ___ / Seznam ___
SPF/DKIM/DMARC:   ___ / ___ / ___
Idempotency:      mechanismus provozovatele: ___ (ověřeno v dokumentaci ___)
Šablon hotovo:    9/9

Rozhodnutí mimo specifikaci:
  1. ...

Nalezené chyby ve specifikaci:
  1. ...

Co mě znepokojuje:
  1. ...
```

Poslední dvě sekce nevyplňuj „nic". Ve čtyřech fázích jsi v zadání našel dvanáct chyb, z toho čtyři vážné. Tahle fáze má navíc externí závislost, jejíž chování si musíš ověřit v dokumentaci, ne v mém textu — a tam je moje spolehlivost nejnižší.
