# CANONICAL

Version: 2026-07-25.2

# FÁZE 5 — CHECKPOINT REPORT

Datum: 2026-07-25  
Stav: kódová část dokončena, manuální doručitelnost čeká na konfiguraci domény

## Hotovo

- `NotificationLog` delivery tracking: `SENDING`, `DELIVERED`, `BOUNCED`,
  `COMPLAINED`, počet pokusů, claim a retry timestamp; migrace
  `add_notification_delivery_tracking` je aplikovaná.
- Devět serverově renderovaných transakčních šablon, HTML i povinný plain-text
  obsah, formátování času pouze přes `src/lib/format.ts` a náhledy v
  `docs/emails/`.
- Resend `EmailChannel` používá sdílenou ověřenou doménu v `From` a e-mail
  tenanta pouze v `Reply-To`; SMS je záměrně jen `NotImplementedError` stub.
- Dispatcher claimuje řádky přes `FOR UPDATE SKIP LOCKED`, odesílá mimo
  transakci, re-checkuje rezervaci i reputaci e-mailu a obnovuje starý
  `SENDING` claim po 15 minutách.
- Retry: transientní chyby 1/5/25 minut s jitterem ±20 %, `Retry-After` má
  přednost; trvalé chyby se neopakují. Zrušená rezervace neodešle připomínku.
- Resend webhook ověřuje syrové tělo přes Svix; z `providerId` odvodí tenant,
  mapuje delivered/hard bounce/complaint a aktualizuje klienta.
- `booking_rescheduled` při trvalém selhání zapíše audit, error log a frontuje
  `tenant_alert`, bez smyčky alertů.
- Vercel Cron: dispatch po 5 minutách, purge notification historie denně 03:30
  a denní `purge-idempotency` z nedodělané Fáze 3. Všechny jsou chráněné
  `CRON_SECRET` a neovlivňují cache dostupnosti.
- Resend idempotence ověřena v aktuální dokumentaci: Node SDK používá
  `resend.emails.send(payload, { idempotencyKey })`; klíč je `NotificationLog.id`,
  je nejvýše 256 znaků a Resend jej drží 24 hodin. Stejný klíč musí mít stejný
  payload. Viz [Resend Idempotency Keys](https://resend.com/docs/dashboard/emails/idempotency-keys).

## Ověření kódu

- Vitest: **139/139**
- `pnpm typecheck`: prošel
- `pnpm lint`: prošel
- `pnpm build`: prošel
- Build hlásí pouze známý, neblokující warning volitelného peer importu
  `prettier` z `@react-email/render`; `prettier` se záměrně neinstaluje.

## Blokováno na doručitelnosti

Od vás potřebuji tyto vstupy a přístupy:

1. **Odesílací subdoménu** pro sdílenou identitu, doporučeně například
   `mail.vasedomena.cz`, a právo upravit její DNS (nebo hotové DNS změny).
2. Z Resend Dashboardu přesné, pro daný region vygenerované hodnoty těchto
   záznamů. Názvy a hodnoty nekopírujte z příkladu, Resend je generuje pro
   konkrétní doménu:
   - `send.<odesílací-doména>` — **MX**, priorita 10 (SPF feedback/bounce cesta);
   - `send.<odesílací-doména>` — **TXT** SPF;
   - jeden až tři selektory `*._domainkey.<odesílací-doména>` — **CNAME nebo
     TXT** DKIM, přesně podle Dashboardu;
   - `_dmarc.<odesílací-doména>` — **TXT** DMARC. Začít s
     `v=DMARC1; p=none; rua=mailto:<schránka-pro-reporty>` a po ověření přejít
     na `p=quarantine` nebo `p=reject`;
   - tracking CNAME z Resendu **nepřidávat / open a click tracking v Resendu
     vypnout**, protože specifikace výslovně zakazuje tracking pixely.
   Resend pro odesílání vyžaduje SPF, DKIM a MX; po ověření domény SPF a DKIM
   procházejí. [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction)
   a [diagnostika názvů záznamů](https://resend.com/docs/knowledge-base/what-if-my-domain-is-not-verifying).
3. Produkční hodnoty env proměnných (do hostingu, nikoli do repozitáře):
   - `RESEND_API_KEY` — produkční API key s minimálním oprávněním k odesílání;
   - `EMAIL_FROM_DOMAIN` — ověřená odesílací subdoména bez `@`, např.
     `mail.vasedomena.cz`;
   - `RESEND_WEBHOOK_SECRET` — signing secret pro endpoint
     `/api/webhooks/resend`;
   - `CRON_SECRET` — dlouhý náhodný secret pro Vercel Cron;
   - `PUBLIC_APP_URL` — veřejný kanonický základ pro management odkazy, pokud
     tenant nemá `customDomain`.
4. Přístup do Resend Dashboardu alespoň pro ověření domény, založení webhooku
   na `https://<app>/api/webhooks/resend` (events `email.delivered`,
   `email.bounced`, `email.complained`) a bezpečný testovací inbox pro Gmail,
   Outlook a Seznam.cz.

Po dodání doběhnou přesně tyto tři manuální testy:

1. **Inbox placement:** `booking_confirmed` na Gmail, Outlook a Seznam.cz;
   zaznamenat inbox/promo/spam, display From, Reply-To, HTML i plain text.
2. **Autentizace:** u všech tří přijatých zpráv ověřit hlavičky
   `spf=pass`, `dkim=pass`, `dmarc=pass` a potvrdit nepřítomnost
   `List-Unsubscribe`, tracking pixelu i tracking linku.
3. **Životní cyklus:** poslat testovací `booking_rescheduled`, potvrdit funkční
   management odkaz, pak v Resend Dashboardu doručit test hard-bounce a
   complaint webhook; ověřit `BOUNCED`/`COMPLAINED`, suppressi dalšího odeslání
   a platný Svix podpis.

## Nalezené chyby ve specifikaci

1. §6 současně požaduje delaye 1/5/25 minut a „max 3 pokusy“, zatímco testovací
   část říká, že má být po třetím pokusu `FAILED`. Tři retry delaye by znamenaly
   čtyři send pokusy. Implementace používá tři celkové pokusy; třetí neúspěch
   je `FAILED`, takže 25minutový krok je zdokumentovaná, ale v této interpretaci
   nedosažitelná větev.
2. §5 krok 4 by při doslovném použití přeskočil také notifikace o zrušení,
   protože jejich Appointment už má stav `CANCELLED_*`. Implementace re-check
   aktivního stavu aplikuje na potvrzení/připomínky/přesun; cancellation a
   tenant-alert zprávy jsou z něj správně vyňaty.
3. Resend při založení domény nabízí tracking CNAME a jeho ukázkové nastavení
   uvádí zapnuté open tracking. To je v přímém konfliktu se zákazem tracking
   pixelů ve §3.5; report proto požaduje tracking vypnout, nikoli DNS záznam
   bezmyšlenkovitě přidat.

## Co mě znepokojuje

1. `NotificationLog` neukládá `svix-id`. Stavové přechody webhooku jsou
   idempotentní, takže duplicitní webhook nic nerozbije, ale chybí forenzní
   důkaz přesně jednou zpracované doručenky. Budoucí observability fáze by měla
   ukládat identifikátor webhook eventu bez narušení tenant izolace.
2. Trvalá chyba při API sendu nemusí vždy znamenat hard bounce adresy; může jít
   i o chybně nakonfigurovaný požadavek. Před ostrým spuštěním je třeba na
   skutečných Resend odpovědích ověřit, že označení `emailInvalidAt` zůstává
   omezené na skutečně neplatné adresy a definitivní bounce webhooky.
3. Sdílená odesílací doména znamená sdílenou reputaci. I při technicky správném
   SPF/DKIM/DMARC může jeden tenant se špatnou databází adres poškodit inbox
   placement ostatním; dashboard metrik a provozní alert na bounce/complaint
   rate je potřebný před výraznějším růstem objemu.
