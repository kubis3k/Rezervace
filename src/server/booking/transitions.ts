import type { AppointmentStatus } from "@prisma/client";

export type Actor = "CLIENT" | "STAFF" | "SYSTEM";

const allowedTransitions = new Set<string>([
  "PENDING_DEPOSIT:CONFIRMED:SYSTEM",
  "PENDING_DEPOSIT:CANCELLED_BY_SALON:STAFF",
  "PENDING_DEPOSIT:CANCELLED_BY_SALON:SYSTEM",
  "CONFIRMED:ARRIVED:STAFF",
  "CONFIRMED:NO_SHOW:STAFF",
  // Barber finishes the cut and wants "Hotovo" without having tapped "Přišel"
  // first. Requiring the intermediate step means it gets skipped, appointments
  // sit in CONFIRMED forever, and no-show suggestions pile up for clients who
  // did turn up. See HANDOFF §5.4/28b.
  "CONFIRMED:COMPLETED:STAFF",
  "CONFIRMED:CANCELLED_BY_CLIENT:CLIENT",
  "CONFIRMED:CANCELLED_BY_CLIENT:STAFF",
  "CONFIRMED:CANCELLED_BY_SALON:STAFF",
  "ARRIVED:COMPLETED:STAFF",
  "ARRIVED:NO_SHOW:STAFF",
]);

export function canTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  actor: Actor,
): boolean {
  return allowedTransitions.has(`${from}:${to}:${actor}`);
}
