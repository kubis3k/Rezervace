import { describe, expect, it } from "vitest";

import { renderTemplate } from "@/lib/notifications/templates";
import type { NotificationTemplate, TemplateContext } from "@/lib/notifications/types";

const context: TemplateContext = {
  tenant: { name: "Pepa Barber", timezone: "Europe/Prague", currency: "CZK", address: "Hlavní 1, Praha", phone: "+420123456789", email: "pepa@example.cz", mapsUrl: "https://maps.example.test", cancellationPolicyText: "Zrušení nejpozději 4 hodiny předem." },
  client: { name: "Jan Novák", phone: "+420987654321" },
  appointment: { id: "appointment", startsAt: new Date("2026-08-14T14:30:00.000Z"), serviceName: "Střih", priceCzk: 600, barberName: "Marek", publicToken: "token" },
  managementUrl: "https://pepa.example.test/r/token",
};
const templates: NotificationTemplate[] = ["booking_confirmed", "reminder_24h", "reminder_2h", "booking_cancelled_by_client", "booking_cancelled_by_salon", "booking_rescheduled", "waitlist_offer", "waitlist_expired", "tenant_alert"];

describe("transactional templates", () => {
  it.each(templates)("renders %s with HTML, text, and full management URL", async (template) => {
    const rendered = await renderTemplate(template, context);
    expect(rendered.html).toContain("Přesunout");
    expect(rendered.text).toContain("https://pepa.example.test/r/token");
    expect(rendered.text).toContain("Hlavní 1, Praha");
    expect(rendered.html).not.toContain("List-Unsubscribe");
  });

  it("uses the tenant timezone, not the server timezone", async () => {
    const prague = await renderTemplate("booking_confirmed", context);
    const newYork = await renderTemplate("booking_confirmed", { ...context, tenant: { ...context.tenant, timezone: "America/New_York" } });
    expect(prague.subject).not.toBe(newYork.subject);
  });
});
