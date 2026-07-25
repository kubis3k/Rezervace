import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { dispatchDueNotifications } from "@/lib/notifications/dispatcher";
import type { NotificationChannel, OutboundMessage } from "@/lib/notifications/types";
import { createBooking } from "@/server/booking/createBooking";
import { cancelBooking } from "@/server/booking/cancelBooking";
import { runWithTenantContext } from "@/server/tenancy/context";
import { BOOKING_NOW, bookingAt, bookingInput, bookingOptions, createBookingFixture, deleteBookingFixture, ownerPrisma, type BookingFixture } from "./booking-fixtures";

let fixture: BookingFixture;
const messages: OutboundMessage[] = [];
const channel: NotificationChannel = { type: "EMAIL", send: async (message) => { messages.push(message); return { providerId: `provider-${messages.length}` }; } };

beforeAll(async () => { fixture = await createBookingFixture("notifications"); });
afterAll(async () => { await deleteBookingFixture(fixture); });

function create(input: ReturnType<typeof bookingInput>) {
  return runWithTenantContext({ tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug }, () => createBooking(input, bookingOptions()));
}

describe("notification dispatcher", () => {
  it("claims and sends a due confirmation exactly once", async () => {
    const result = await create(bookingInput(fixture, { startsAtIso: bookingAt("2026-04-24").toISOString() }));
    expect(result.ok).toBe(true);
    const dispatched = await dispatchDueNotifications({ now: BOOKING_NOW, channel });
    expect(dispatched.sent).toBeGreaterThanOrEqual(1);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.idempotencyKey).toBeTruthy();
    const repeated = await dispatchDueNotifications({ now: BOOKING_NOW, channel });
    expect(repeated.sent).toBe(0);
    expect(messages).toHaveLength(1);
  });

  it("re-checks a cancelled appointment before sending its reminder", async () => {
    const result = await create(bookingInput(fixture, { startsAtIso: bookingAt("2026-04-22", "10:00").toISOString(), clientPhone: "+420777008888" }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await runWithTenantContext({ tenantId: fixture.tenantId, tenantSlug: fixture.tenantSlug }, () => cancelBooking({ publicToken: result.appointment.publicToken }, { now: BOOKING_NOW, actor: "CLIENT", onSlotFreed: async () => undefined }));
    await ownerPrisma.notificationLog.updateMany({ where: { appointmentId: result.appointment.id, template: "reminder_24h" }, data: { status: "QUEUED", errorMessage: null, scheduledFor: BOOKING_NOW } });
    const before = messages.length;
    await dispatchDueNotifications({ now: BOOKING_NOW, channel });
    const reminder = await ownerPrisma.notificationLog.findFirstOrThrow({ where: { appointmentId: result.appointment.id, template: "reminder_24h" } });
    expect(reminder).toMatchObject({ status: "SKIPPED", errorMessage: "APPOINTMENT_CANCELLED" });
    expect(messages.slice(before).every((message) => !message.subject.startsWith("Zítra v"))).toBe(true);
  });
});
