export type BookingConflictCode = "SLOT_INVALID" | "SLOT_TAKEN";

export function isBookingSlotConflict(code: string | undefined): boolean {
  return code === "SLOT_INVALID" || code === "SLOT_TAKEN";
}
