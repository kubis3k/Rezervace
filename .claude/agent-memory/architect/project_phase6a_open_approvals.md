---
name: phase6a-open-approvals
description: Phase 6a (admin auth/calendar/dnes) plan exists at .claude/state/plan-6a.md and is blocked on two user approvals before coding starts
metadata:
  type: project
---

Plán Fáze 6a je napsaný v `.claude/state/plan-6a.md` (9 inkrementů). Před začátkem
implementace čeká na dvě rozhodnutí uživatele:

1. **Migrace nad rámec `docs/PHASE-6A.md` §2.4** — nová RLS policy `membership_self_read`
   na `Membership` (`userId = current_setting('app.user_id', true)`). Bez ní nelze
   načíst seznam členství uživatele (RLS i Prisma extension jsou tenant-scoped a
   cross-tenant čtení vrátí 0 řádků), takže `resolveActiveTenant`/TenantSwitcher z §2.3
   nejde postavit. Alternativa bez migrace = smyčka přes všechny tenanty na každý request.
2. **Vypuštění resize kalendáře (§5.5)** — `rescheduleBooking` délku rezervace měnit neumí
   (počítá ji z `ServiceBarber`/`Service`) a §9/15 zakazuje jinou změnu v `src/server/booking/`
   než §7.3.

**Why:** obojí je střet zadání s kódem, který §9/15 a §2.4 zakazují vyřešit tiše; HANDOFF §7/10
navíc vyžaduje nahlásit chybu ve specifikaci, ne ji opravit.
**How to apply:** než někdo začne kódovat 6a, ověř, zda tato dvě rozhodnutí padla; pokud ne,
požaduj je. Ostatní nálezy jsou v §4 plánu jako K1–K10.
