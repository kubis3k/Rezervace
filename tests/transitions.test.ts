import { AppointmentStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { canTransition, type Actor } from "@/server/booking/transitions";

const allowed: Array<[AppointmentStatus, AppointmentStatus, Actor]> = [
  ["PENDING_DEPOSIT", "CONFIRMED", "SYSTEM"],
  ["PENDING_DEPOSIT", "CANCELLED_BY_SALON", "STAFF"],
  ["PENDING_DEPOSIT", "CANCELLED_BY_SALON", "SYSTEM"],
  ["CONFIRMED", "ARRIVED", "STAFF"],
  ["CONFIRMED", "NO_SHOW", "STAFF"],
  ["CONFIRMED", "CANCELLED_BY_CLIENT", "CLIENT"],
  ["CONFIRMED", "CANCELLED_BY_CLIENT", "STAFF"],
  ["CONFIRMED", "CANCELLED_BY_SALON", "STAFF"],
  ["ARRIVED", "COMPLETED", "STAFF"],
  ["ARRIVED", "NO_SHOW", "STAFF"],
];

describe("booking status transitions", () => {
  it.each(allowed)("%s -> %s by %s is allowed", (from, to, actor) => {
    expect(canTransition(from, to, actor)).toBe(true);
  });

  it.each([
    "COMPLETED",
    "NO_SHOW",
    "CANCELLED_BY_CLIENT",
    "CANCELLED_BY_SALON",
  ] as AppointmentStatus[])("%s is terminal", (from) => {
    for (const to of Object.values(AppointmentStatus)) {
      for (const actor of ["CLIENT", "STAFF", "SYSTEM"] as Actor[]) {
        expect(canTransition(from, to, actor)).toBe(false);
      }
    }
  });

  it("allows the client only to cancel a confirmed booking", () => {
    for (const from of Object.values(AppointmentStatus)) {
      for (const to of Object.values(AppointmentStatus)) {
        expect(canTransition(from, to, "CLIENT")).toBe(
          from === "CONFIRMED" && to === "CANCELLED_BY_CLIENT",
        );
      }
    }
  });
});
