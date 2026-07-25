# BUILD FÁZE 6a — AUTH, OPRÁVNĚNÍ, KALENDÁŘ, DNES

<!-- CANONICAL · PHASE-6a v1.1 · 2026-07-25 -->

> Navazuje na `docs/HANDOFF.md`, `docs/SPEC.md` (§13, §14.4, §15) a fáze 3–5. Když si dokumenty odporují, platí tento pro fázi 6a a **řekni mi to nahlas**.
>
> **Fáze 6 je objemově největší v projektu, proto je rozdělená.** 6a staví bezpečnostní základ a dvě obrazovky, na kterých personál reálně pracuje. 6b (klienti, služby, tým, pracovní doba, nastavení, statistiky) dostaneš po checkpointu 6a.
>
> **Riziko této fáze je oprávnění a znovupoužití booking core.** Chyba v prvním znamená, že barber vidí rezervace kolegů. Chyba ve druhém znamená, že přesun kalendářem obejde rotaci tokenu, notifikace, audit a invalidaci cache — a bude to vypadat, že funguje.
>
> **Auth v projektu neexistuje.** Fáze 0–5 ho nepotřebovaly, protože veřejné flow je bez registrace. Stavíš ho tady od nuly.

---

## 0. PREREQUISITES

Ověř proti repozitáři a **potvrď jednotlivě**. Cokoliv chybí → **zastav a nahlas**:

- [ ] `docs/HANDOFF.md` přečtený, zvlášť §5 (63 uzavřených rozhodnutí) a §6 (nosné invarianty)
- [ ] 139/139 testů, `test:tz` ve třech zónách, `prisma migrate status` synchronní
- [ ] EXCLUDE constraint `appointment_no_overlap` ověřený ručně (`23P01`)
- [ ] `rescheduleBooking`, `cancelBooking`, `createBooking` funkční z Fáze 3
- [ ] `canTransition(from, to, actor)` z Fáze 3 — 10 povolených trojic
- [ ] Prisma cache extension invaliduje automaticky na zápisech (Fáze 3 §5)
- [ ] `NotificationLog` dispatcher běží, `booking_rescheduled` má critical-failure cestu (Fáze 5 §4)
- [ ] `src/lib/format.ts` je jediné místo formátování času, vynuceno ESLintem
- [ ] `User`, `Membership`, `Role`, a Auth.js modely (`Account`, `Session`, `VerificationToken`) jsou ve schématu z Fáze 1

**Balíčky, které smíš instalovat** (a jen tyto): `next-auth@beta`, `@auth/prisma-adapter`, `@dnd-kit/core`, `@dnd-kit/utilities`, `@dnd-kit/modifiers`. Nic dalšího bez dotazu.

**Schéma měnit MŮŽEŠ** jen podle §2.4. Autorizovaná změna v booking core je jen ta v §7.3.

---

## 1. CO STAVÍŠ

```
src/auth.ts                      Auth.js v5 konfigurace
src/app/(auth)/prihlaseni/       magic link login
src/app/(auth)/overeni/          "zkontroluj e-mail"

src/app/(admin)/layout.tsx       shell: light theme, nav, tenant switcher, alerty
src/app/(admin)/app/page.tsx     redirect podle role
src/app/(admin)/app/kalendar/    desktop kolonový kalendář
src/app/(admin)/app/dnes/        mobilní chronologický seznam

src/server/auth/
  session.ts                     getSession, resolveActiveTenant
  requireRole.ts                 guard pro server actions
  scope.ts                       appointmentScope(session) → Prisma where
src/server/admin/
  appointments.ts                server actions: status, quick add, přesun
  alerts.ts                      critical-failure alerty z AuditLog

src/components/admin/
  CalendarGrid.tsx  BarberColumn.tsx  AppointmentBlock.tsx
  AppointmentPanel.tsx             side panel s akcemi
  QuickAddDialog.tsx
  TodayList.tsx  TodayCard.tsx
  AlertBanner.tsx  TenantSwitcher.tsx  StatusBadge.tsx

src/app/api/cron/mark-no-shows/route.ts
```

---

## 2. AUTH

### 2.1 Konfigurace

Auth.js v5, Prisma adapter, **database sessions** (ne JWT — potřebuješ okamžité odvolání přístupu při odebrání členství).

**Jediný provider: magic link (e-mail).** Žádná hesla ve v1 — nemusíš řešit reset, sílu, ani úniky.

**Odesílání ověřovacích e-mailů jde přes existující `EmailChannel`**, ne přes vlastní SMTP nastavení Auth.js. Důvod: doručitelnost jede na naší verifikované doméně (HANDOFF §5.7/41) a přihlašovací e-mail, který skončí ve spamu, znamená, že se personál nepřihlásí. Vlastní `sendVerificationRequest`, který zavolá `NotificationService`.

Šablona `auth_magic_link`: krátká, bez brandingu tenanta (uživatel může patřit do víc salonů), platnost odkazu **15 minut**, jednorázový.

### 2.2 Admin běží na jednom hostu

```
pepa.example.cz     → veřejná část tenanta (Fáze 4)
app.example.cz      → admin, tenant se bere ze session/membershipu
```

**Nemíchej to.** Admin na subdoméně tenanta by znamenal, že uživatel se dvěma salony se musí přihlašovat dvakrát.

### 2.3 Aktivní tenant

Uživatel může mít **víc členství** (barber pracuje ve dvou salonech). Proto:

- `resolveActiveTenant(session)`: jedno členství → automaticky ono; víc → hodnota z cookie `active_tenant`, jinak první podle názvu
- `TenantSwitcher` v shellu, viditelný **jen když má uživatel >1 členství**
- Přepnutí tenanta: nastav cookie a **invaliduj cache adminu**, ne celý session
- **Každá server action a každý loader si aktivní tenant resolvuje sám ze session.** Nikdy z URL, nikdy z parametru requestu — jinak si uživatel přepne tenanta podvržením parametru.

### 2.4 Změna schématu (autorizovaná, jiná ne)

```prisma
model Session { /* ... Auth.js standard ... */ }
model Account { /* ... */ }
model VerificationToken { /* ... */ }
```
Pokud už z Fáze 1 existují, **neduplikuj je** a jen dogeneruj, co adapter vyžaduje.

`Membership` doplň:
```prisma
  lastActiveAt DateTime?    // pro řazení ve switcheru
```

Migrace `add_auth_session_tables` (nebo `add_membership_last_active`, pokud Auth.js modely existují).

### 2.5 Bootstrap

Onboarding nového tenanta je **Fáze 8**. V 6a se přihlašují jen uživatelé, kteří už v DB existují — ze seedu. Pozvánky do týmu jsou **6b**.

Do seedu přidej: OWNER, MANAGER a dva BARBERy pro tenanta „Pepa Barber", plus jednoho uživatele s členstvím v **obou** tenantech (pro test switcheru).

---

## 3. OPRÁVNĚNÍ — nejrizikovější část fáze

Matice ze SPEC §15. V 6a jsou relevantní tyto řádky:

| Akce | OWNER | MANAGER | BARBER |
|---|---|---|---|
| Vidí rezervace | všechny | všechny | **jen své** |
| Vytvoří / změní / zruší rezervaci | ✅ | ✅ | **jen své** |
| Změní status (Přišel/Nepřišel/Hotovo) | ✅ | ✅ | **jen své** |
| Vidí kalendář všech barberů | ✅ | ✅ | ❌ |
| Vidí alerty tenanta | ✅ | ✅ | ❌ |

### 3.1 Scoping patří do datové vrstvy, ne do UI

Skrytí v UI **není bezpečnostní opatření.** Barber, který zná `appointmentId`, ho jinak přečte přes server action.

Postav **jeden** helper a používej ho všude:

```ts
// src/server/auth/scope.ts
export function appointmentScope(session: AdminSession): Prisma.AppointmentWhereInput {
  if (session.role === "BARBER") {
    if (!session.barberId) throw new ForbiddenError("BARBER without barberId");
    return { barberId: session.barberId };
  }
  return {};
}
```

**Každý** čtecí i zápisový dotaz nad `Appointment` v adminu skládá `where` z tohoto helperu. Ne ručně napsaná podmínka „tady si to odfiltruju".

`requireRole(["OWNER","MANAGER"])` na začátku každé server action, která není povolená BARBERovi. **Chybějící kontrola = failed review**, i když UI tlačítko nezobrazuje.

### 3.2 BARBER bez `barberId`

`Membership.barberId` je nullable. Uživatel s rolí BARBER a bez `barberId` je nekonzistentní stav (vznikne, když někdo smaže `Barber` a nechá členství). **Nesmí vidět nic** — `ForbiddenError`, ne prázdný seznam. Prázdný seznam vypadá jako „nemám dnes nic" a barber nepřijde do práce.

### 3.3 Testy oprávnění jsou povinné pro celou matici

Ne „otestoval jsem, že barber nevidí cizí rezervace". **Parametrizovaně přes 3 role × 5 akcí**, včetně pokusu o přímé volání server action s cizím `appointmentId`.

---

## 4. ADMIN SHELL

- **Light theme** (HANDOFF §5.8/58 — šest barevných statusů se v dark režimu nedá rozlišit a barber se do kalendáře kouká osm hodin denně)
- Nav: Kalendář, Dnes, (ostatní položky zašedlé se „Připravujeme" — 6b)
- `TenantSwitcher` jen při >1 členství
- Odhlášení
- **`AlertBanner`** nahoře, když existuje nevyřízený alert:

| Alert | Zdroj | Priorita |
|---|---|---|
| Selhalo odeslání `booking_rescheduled` | `AuditLog` action `notification.critical_failure` | **kritická** — klient ztratil přístup ke své rezervaci |
| Návrhy no-show ke schválení | §7 | běžná |
| `accentColor` s nedostatečným kontrastem | validace z Fáze 4 | nízká |

Kritický alert musí obsahovat **jméno a telefon klienta jako `tel:` link** a instrukci „zavolejte klientovi a předejte nový odkaz". Ne jen „notifikace selhala".

---

## 5. KALENDÁŘ (desktop)

### 5.1 Rozvržení

- Sloupec = barber, vertikální osa = čas, mřížka **15 minut**
- Zobrazený rozsah = od nejranějšího po nejpozdější pracovní okno **dne**, ne 00:00–24:00
- Přepínač den / týden. V týdenním pohledu sloupec = den (jen při 1 vybraném barberovi), jinak zůstaň u dne
- BARBER vidí jen svůj sloupec (§3.1)
- Barvy statusů z SPEC §14.1 (`--color-status-*`)
- Mimopracovní čas a výjimky vizuálně odliš (šrafování), aby bylo vidět, že tam nejde nic vložit
- **Časy renderuj přes `src/lib/format.ts` v zóně tenanta** (HANDOFF §6/1)

### 5.2 Side panel po kliknutí na rezervaci

Klient (jméno, telefon jako `tel:`), služba, cena, **historie klienta**, poznámka klienta, interní poznámka, a akce:

**Historie klienta se POČÍTÁ, nečte se z čítačů.** `Client` nemá `visitCount` ani `noShowCount` — počet návštěv, počet no-show a datum poslední návštěvy odvoď přes `groupBy` z `Appointment` v `src/server/clients/stats.ts`, podpořené indexem `[tenantId, clientId, status]`. Nezaváděj denormalizované čítače (HANDOFF §5.4/28c).

`Přišel` · `Hotovo` · `Nepřišel` · `Zrušit` · `Přesunout`

Každá akce jde přes `canTransition(from, to, "STAFF")`. Nepovolený přechod se **nezobrazí**, ne že se zobrazí a selže.

### 5.3 Drag & drop — jde VÝHRADNĚ přes `rescheduleBooking`

**Toto je nejdůležitější pravidlo celé fáze.**

Nepiš vlastní `prisma.appointment.update({ startsAt })`. Přesun kalendářem musí projít existující funkcí z Fáze 3, protože ta zajišťuje:

1. správné pořadí UPDATE-před-INSERT (jinak přesun o 15 min koliduje sám se sebou)
2. **rotaci `publicToken`**
3. `booking_rescheduled` notifikaci
4. `AuditLog` s odkazem na původní rezervaci
5. invalidaci cache pro **oba** barbery
6. ověření proti EXCLUDE constraintu

Vlastní update path vypadá, že funguje, a ztratí všech šest.

**Důsledek, který musí být v UI vidět:** přesun kalendářem **zruší klientovi starý odkaz** a pošle nový e-mailem. Potvrzovací dialog to musí říct:

> „Přesunout Jan Novák z 16:30 na 17:00? Klientovi odejde e-mail s novým termínem a jeho původní odkaz na rezervaci přestane platit."

A když `booking_rescheduled` trvale selže, personál to musí vidět jako kritický alert (§4) — jinak klient neví o změně a nemůže se ke své rezervaci dostat.

### 5.4 Optimistická aktualizace s rollbackem

Drag&drop bez optimistického UI působí rozbitě (blok se vrátí a po půl sekundě přeskočí). Drag&drop **bez rollbacku** je horší — blok zůstane na novém místě, i když se přesun nepovedl, a personál si myslí, že je hotovo.

- Při dropu přesuň blok okamžitě, s vizuálním příznakem „ukládá se"
- Při chybě **vrať ho na původní místo** a zobraz konkrétní důvod (`SLOT_TAKEN` → „Někdo mezitím obsadil 17:00")
- Nikdy nenechávej blok na novém místě po chybě

### 5.5 Resize = změna délky

Resize bloku mění délku konkrétní rezervace, ne službu. Prochází stejnou validací (EXCLUDE, dostupnost, buffer). Když nová délka nevejde, resize se vrátí.

**Cenu resize NEMĚNÍ.** Cena je snapshot z rezervace; když má personál účtovat jinak, změní službu, ne délku.

### 5.6 Quick add v prázdném slotu

Klik na `+` v prázdném slotu → dialog: jméno, telefon, služba, (barber a čas předvyplněné z místa kliknutí).

Jde přes `createBooking` se `source = ADMIN` — viz autorizovaná změna v §7.3.

### 5.7 Souběh dvou lidí v kalendáři

Dva zaměstnanci ve stejném kalendáři se musí vidět. **Nestavěj websockety.** Polling každých 30 s odpovídá TTL cache (HANDOFF §5.5/33) a je to dost. Při konfliktu vyhrává EXCLUDE constraint a druhý dostane hezkou chybu.

Pauzuj polling během aktivního dragu, ať se pod rukou nepřekreslí mřížka.

---

## 6. DNES (mobil)

**Na mobilu žádný kalendář** (HANDOFF §5.8/59). Barber drží mobil v jedné ruce a strojek v druhé.

- Chronologický seznam **dneška**, velké karty
- Na kartě: čas, jméno klienta, služba, cena, status badge
- **Jedním tapem** změna statusu (`Přišel` / `Hotovo` / `Nepřišel`)
- Telefon jako `tel:` a adresa jako navigace = **přímé akce**, ne skryté v detailu
- Aktuální a nejbližší termín vizuálně zvýrazněné; proběhlé zašedlé
- Tap targety **min. 44×44 px**
- BARBER vidí své, OWNER/MANAGER přepínač barbera

---

## 7. NO-SHOW A AUTORIZOVANÉ ZMĚNY

### 7.1 `mark-no-shows` cron — odložený z Fáze 5

```
každou hodinu, CRON_SECRET
CONFIRMED rezervace, kde endsAt + 2 h < now
  → NEMĚŇ STATUS. Vytvoř návrh, který se zobrazí v adminu.
```

**Označení no-show je vždy lidské rozhodnutí.** Automatické označení znamená, že klient, který přišel a personál to jen nezaklikal, dostane no-show do karty a při dalším pokusu o rezervaci narazí na politiku, kterou si nezasloužil.

Návrh ukládej jako `AuditLog` action `appointment.no_show_suggested` (nový model nezakládej). Admin ho odklikne na `NO_SHOW` nebo na `COMPLETED`.

Cron **nezapisuje** do modelů ovlivňujících dostupnost → v komentáři explicitně uveď, že neinvaliduje cache (pravidlo z Fáze 3 §5.2).

### 7.2 Terminální stavy nemají „zpět"

`COMPLETED`, `NO_SHOW` a oba `CANCELLED_*` nemají žádný odchozí přechod, ani pro OWNERa (Fáze 3 §2.3).

**Bude ti to připadat jako chybějící feature. Není.** Historie se nepřepisuje; když se personál splete, vytvoří novou rezervaci. Undo tlačítko **nepřidávej** — a když si myslíš, že je potřeba, napiš to do reportu, neimplementuj.

### 7.3 Autorizovaná změna v `createBooking` (jediná)

Personál bere rezervace telefonem a platí pro něj jiná pravidla než pro klienta na webu. Uprav `createBooking` tak, že při `source === "ADMIN"` **a ověřené staff session**:

**PŘESKOČÍ se:**
- IP rate limit a telefonní rate limit (3/24h) — personál není útočník
- `LEAD_TIME_VIOLATION` — „můžu přijít za 20 minut?" je legitimní telefonát
- `HORIZON_VIOLATION` — personál smí zapsat termín dál, než dovoluje web
- povinný `consentAcknowledged` — souhlas na telefonu neklikne nikdo

**NEPŘESKOČÍ se (nikdy):**
- kontrola dostupnosti
- EXCLUDE constraint
- `CLIENT_BLOCKED`
- idempotence
- `AuditLog` — **navíc zaznamenej, že šlo o telefonickou rezervaci a který uživatel ji vytvořil**

Ověření staff session dělej **serverově**, nikdy podle `source` z requestu. Klient, který pošle `source: "ADMIN"`, musí dostat stejné zacházení jako `WEB`.

Zapiš do `docs/DECISIONS.md` včetně GDPR odůvodnění (transakční vztah, oprávněný zájem, zaznamenaný telefonický původ).

---

## 8. TESTY

### Oprávnění (povinné, parametrizovaně)
- 3 role × 5 akcí (čtení, quick add, změna statusu, přesun, zrušení) — celá matice
- BARBER volá server action s **cizím** `appointmentId` → `Forbidden`, ne prázdný výsledek
- BARBER **bez** `barberId` → `Forbidden` u všech akcí, nikdy prázdný seznam
- Uživatel se dvěma členstvími: data se nikdy nemíchají mezi tenanty
- Podvržení aktivního tenanta parametrem requestu **nemá efekt**
- Odebrání členství → existující session okamžitě ztrácí přístup (database sessions)

### Kalendář a booking core
- Drag&drop **volá `rescheduleBooking`** (spy) — ne vlastní update. Ověř, že vznikl nový token, `booking_rescheduled` řádek, `AuditLog` s `rescheduledFromId` a invalidace pro oba barbery.
- Přesun o 15 minut (kratší než délka služby) **uspěje** — regrese na pořadí UPDATE-před-INSERT
- Přesun na obsazený slot → původní rezervace **zůstane aktivní**, blok se v UI vrátí, zobrazí se `SLOT_TAKEN`
- Resize na délku, která nevejde → vrátí se, cena **nezměněna**
- Quick add jako STAFF: prochází s časem za 20 min (lead time přeskočen), **ale** na obsazený slot selže
- Quick add s podvrženým `source: "ADMIN"` z veřejného requestu → **platí normální limity**
- `canTransition`: terminální stav nemá odchozí přechod ani pro OWNERa

### No-show
- Cron vytvoří návrh, **status zůstane `CONFIRMED`**
- Rezervace mladší než `endsAt + 2 h` návrh nevytvoří
- Dvojí běh cronu nevytvoří duplicitní návrh

### Ostatní
- Časy v kalendáři a v Dnes odpovídají zóně tenanta (test se serverem v UTC)
- `axe` scan na kalendáři a Dnes → 0 serious/critical
- Kritický alert obsahuje telefon klienta jako `tel:` link

---

## 9. ZAKÁZÁNO

1. **Vlastní update path pro přesun nebo zrušení.** Výhradně `rescheduleBooking` / `cancelBooking` z Fáze 3.
2. **Scoping BARBERa jen v UI.** Musí být v datové vrstvě, přes jeden helper.
3. **Prázdný seznam místo `Forbidden`** u nekonzistentního stavu.
4. **Undo terminálních stavů.**
5. **Automatické označení no-show.**
6. **Aktivní tenant z URL nebo z parametru requestu.**
7. **JWT sessions.** Database sessions, kvůli okamžitému odvolání přístupu.
8. **Vlastní SMTP pro Auth.js.** Magic link jde přes existující `EmailChannel`.
9. **Websockety, SSE, realtime knihovny.** Polling 30 s.
10. **Ruční `revalidateTag`.** Invalidace jde přes Prisma extension z Fáze 3.
11. **`toLocaleString` bez `timeZone`** kdekoliv.
12. **Dark theme v adminu.**
13. **Ponechání bloku na novém místě po chybě** drag&dropu.
14. **Změna ceny při resize.**
15. **Jakákoliv jiná změna v `src/server/booking/` než §7.3.** Když ti něco chybí, zastav a nahlas.
16. **Obrazovky z 6b** (klienti, služby, tým, pracovní doba, nastavení, statistiky) a **waitlist admin** (patří k Fázi 7). V navigaci zašedlé se „Připravujeme".

---

## 10. DELIVERABLES

- [ ] Soubory z §1
- [ ] Migrace podle §2.4
- [ ] Seed rozšířený podle §2.5 (OWNER, MANAGER, 2× BARBER, 1 uživatel ve dvou tenantech)
- [ ] Všechny testy z §8 zelené
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm test:tz && pnpm build` čisté
- [ ] `docs/DECISIONS.md`: auth strategie, aktivní tenant, ADMIN výjimky v `createBooking` + GDPR odůvodnění
- [ ] Screenshoty do `docs/screens/admin/`: kalendář (desktop 1440), side panel, potvrzovací dialog přesunu, Dnes (390×844), kritický alert

## 11. CHECKPOINT REPORT

```
FÁZE 6a — HOTOVO

Testy:              X/Y (celý projekt X/Y)
Matice oprávnění:   3 role × 5 akcí, X/15 zelených
Drag&drop:          volá rescheduleBooking ✓/✗
Lighthouse (admin): Perf N / A11y N
axe:                kalendář ___ / dnes ___

Rozhodnutí mimo specifikaci:
  1. ...

Nalezené chyby ve specifikaci:
  1. ...

Co mě znepokojuje:
  1. ...
```

Poslední dvě sekce nevyplňuj „nic". V pěti fázích se v zadání našlo dvanáct chyb, z toho čtyři vážné. Tahle fáze má nejvíc povrchu a nejmíň testovatelných invariantů — pravděpodobnost, že v ní něco je, je vyšší než u předchozích.

**Po checkpointu STOP. 6b nezakládej.**
