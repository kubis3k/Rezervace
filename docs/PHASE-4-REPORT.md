# FÁZE 4 — HOTOVO

Version: 2026-07-25

Testy:            125/125 (25/25 souborů)
Playwright:       10/10 scénářů zelených
Doba rezervace:   7,752 s (limit 30 s, 390×844, včetně network idle)
Lighthouse:       Perf 97 / A11y 100 (limit 90 / 95)
Client bundle:    119 kB First Load JS na `/rezervace` v Turbopack buildu;
                  108 kB ve Webpack bundle analyzeru (strop 140 kB)
LCP / CLS:        1,561 s při Slow 4G / 0 (limit 2,0 s / 0,05)

## Rozhodnutí mimo specifikaci

1. Booking core vrací pro slot obsazený před transakcí `SLOT_INVALID`, zatímco
   skutečný write race vrací `SLOT_TAKEN`. Veřejný wizard obě odpovědi s
   alternativami zobrazuje stejným obnovitelným flow. Booking core zůstal beze
   změny.
2. „Nejbližší volno“ na kartách barberů se před výběrem služby počítá jediným
   bulk voláním pro nejkratší aktivní službu dostupnou všem zobrazeným barberům.
   Loader nedělá cyklus přes barbery ani N+1 dotazy.
3. Serverový QR je vykreslený jako SVG; do klienta se serializuje jen hotové SVG
   a management URL. `qrcode`, `date-fns` ani `date-fns-tz` nejsou v client
   analyzer reportu.

## Dodělávka po přijetí Fáze 4

1. Nová rezervace končí přímo na `/r/[token]?new=1`; dřívější
   `/rezervace/hotovo` bezpečně ignoruje legacy query a přesměruje do wizardu.
2. `/r/*` a budoucí `/w/*` posílají `Referrer-Policy: no-referrer` a
   `X-Robots-Tag: noindex, nofollow`. Outbound odkazy tokenové stránky mají
   `rel="noreferrer noopener"`.
3. `src/env.ts` v produkčním Vercel prostředí hard-failne bez obou Upstash
   credentials; in-memory limiter zůstává jen pro neprodukční běhy.
4. Karty barberů zobrazují jen denní informaci o dostupnosti, nikdy čas.

## Nalezené chyby ve specifikaci

1. Původní whitelist neobsahoval čtyři balíčky, které jiné paragrafy přímo
   vyžadovaly (`@playwright/test`, `lighthouse`, `@next/bundle-analyzer`,
   `qrcode`). Opraveno ve verzi `docs/PHASE-4.md` 2026-07-25.2.
2. Scénář §10.5 předpokládá, že slot zabraný mezi krokem 3 a 4 vždy vrátí
   `SLOT_TAKEN`. Fáze 3 ho při běžném, už commitnutém konfliktu správně odhalí
   dřív jako `SLOT_INVALID`; `SLOT_TAKEN` vzniká až v úzkém write race. Bez
   sjednocení na UI by se tři dodané alternativy zahodily.
3. §3.1 žádá nejbližší volno ještě před výběrem služby, ale dostupnost je
   definovaná pro konkrétní `serviceId` a služba mění délku i přiřazení barberů.
   Specifikace neurčuje, pro kterou službu se karta počítá. Použitá konvence je
   popsána výše a měla by být před Fází 6 kanonizovaná.

## Co mě znepokojuje

1. Produkční správnost IP limitu závisí na přítomnosti Upstash REST credentials.
   Chybějící konfigurace je hlasitá, ale lokální fallback by se na více Vercel
   instancích rozpadl na nezávislá počítadla. Deployment gate musí tyto proměnné
   vyžadovat.
2. Management token je autorizační údaj a potvrzovací stránka ho přijímá v query
   parametru. Je potřeba před nasazením ověřit `Referrer-Policy`, analytiku a
   error reporting, aby celé URL neunikalo do externích systémů.
3. Lighthouse je laboratorní lokální měření nad produkčním buildem. Limit prošel
   s rezervou, ale reálné LCP bude záviset na regionu databáze a cold startu
   dynamického tenant loaderu; po nasazení má následovat RUM/p75 kontrola.
