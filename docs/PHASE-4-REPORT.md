# CANONICAL

Version: 2026-07-25.1

# FÁZE 4 — HOTOVO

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
2. Serverový QR je vykreslený jako SVG; do klienta se serializuje jen hotové SVG
   a management URL. `qrcode`, `date-fns` ani `date-fns-tz` nejsou v client
   analyzer reportu.

## Vyřešeno

1. Produkční env gate pro Upstash je hard fail: bez obou credentials se aplikace
   v produkčním Vercel prostředí nespustí a in-memory limiter zůstává pouze pro
   neprodukční běhy. Vyřešeno v commitu `76b3aa5`.
2. Token již není předáván query parametrem: potvrzení používá jediný kanonický
   route `/r/[token]?new=1`; tokenové stránky posílají `Referrer-Policy:
   no-referrer` a `X-Robots-Tag: noindex, nofollow`, externí odkazy mají
   `rel="noreferrer noopener"`. Vyřešeno v commitu `76b3aa5`.
3. Karty barberů zobrazují jen denní informaci o dostupnosti, nikdy konkrétní
   čas. Tím je nahrazená původní konvence výpočtu času pro nejkratší společnou
   službu. Vyřešeno v commitu `76b3aa5`.
4. Serverový redirect z historické potvrzovací adresy bezpečně zahazuje legacy
   query a vrací uživatele do wizardu. Vyřešeno v commitu `76b3aa5`.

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
   To bylo opraveno změnou konvence na denní dostupnost; konkrétní čas se před
   volbou služby nezobrazuje.

## Co mě znepokojuje

1. Lighthouse je laboratorní lokální měření nad produkčním buildem. Limit prošel
   s rezervou, ale reálné LCP bude záviset na regionu databáze a cold startu
   dynamického tenant loaderu; po nasazení má následovat RUM/p75 kontrola.
