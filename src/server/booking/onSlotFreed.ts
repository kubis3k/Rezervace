export type FreedSlot = {
  tenantId: string;
  barberId: string;
  startsAt: Date;
  blockedUntil: Date;
};

export type SlotFreedHook = (slot: FreedSlot) => Promise<void>;

export const onSlotFreed: SlotFreedHook = async () => {
  // Phase 7 hook point. Waitlist matching intentionally does not exist in v1.
};
