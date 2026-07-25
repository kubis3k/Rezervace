import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

type Catalog = {
  tenant: { timezone: string };
  barbers: Array<{ id: string; slug: string; displayName: string }>;
  services: Array<{
    id: string;
    barberId: string;
    name: string;
  }>;
};

type Slot = {
  barberId: string;
  startsAt: string;
  endsAt: string;
  isDifferentBarber?: boolean;
};

const screenshots = "docs/screens";
let phoneCounter = 100_000;

function nextPhone(): string {
  phoneCounter += 1;
  return `+420 720 ${String(phoneCounter).slice(0, 3)} ${String(phoneCounter).slice(3)}`;
}

function dateInPrague(offsetDays = 0): string {
  const instant = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

function timeInPrague(iso: string): string {
  return new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function dateOfInstantInPrague(iso: string): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

async function catalog(request: APIRequestContext): Promise<Catalog> {
  const response = await request.get("/api/public/catalog");
  expect(response.ok()).toBeTruthy();
  return response.json() as Promise<Catalog>;
}

async function slots(
  request: APIRequestContext,
  selectedCatalog: Catalog,
  barberId = selectedCatalog.barbers[0]!.id,
  serviceId = selectedCatalog.services.find(
    (service) => service.barberId === barberId,
  )!.id,
): Promise<Slot[]> {
  const query = new URLSearchParams({
    serviceId,
    barberIds: barberId,
    fromDate: dateInPrague(),
    toDate: dateInPrague(13),
  });
  const response = await request.get(`/api/public/availability?${query}`);
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as {
    days: Record<string, Slot[]>;
  };
  return Object.values(body.days).flat();
}

async function createBooking(
  request: APIRequestContext,
  selectedCatalog: Catalog,
  slot: Slot,
  phone = nextPhone(),
) {
  const service = selectedCatalog.services.find(
    (item) => item.barberId === slot.barberId,
  )!;
  const response = await request.post("/api/public/bookings", {
    data: {
      barberId: slot.barberId,
      serviceId: service.id,
      startsAtIso: slot.startsAt,
      clientName: "Playwright Klient",
      clientPhone: phone,
      idempotencyKey: crypto.randomUUID(),
      consentAcknowledged: true,
      source: "WEB",
    },
  });
  expect(response.status()).toBe(201);
  return response.json() as Promise<{
    ok: true;
    appointment: { publicToken: string; startsAt: string };
  }>;
}

async function advanceToContact(page: Page, capture = false) {
  await page.goto("/rezervace");
  await expect(page.getByRole("heading", { name: "Kdo se o vás postará?" })).toBeVisible();
  if (capture) await page.screenshot({ path: `${screenshots}/step-1.png`, fullPage: true });

  await page.locator(".choice-card").filter({ hasText: "Marek" }).click();
  await expect(page.getByRole("heading", { name: "Co si dáte?" })).toBeVisible();
  if (capture) await page.screenshot({ path: `${screenshots}/step-2.png`, fullPage: true });

  await page.locator(".service-card").filter({ hasText: "Střih" }).first().click();
  await expect(page.getByRole("heading", { name: "Kdy se vám to hodí?" })).toBeVisible();
  await expect(page.getByRole("radio").first()).toBeVisible();
  const laterDay = page.locator(".day-strip button:not(:has(small))").nth(1);
  await laterDay.click();
  await expect(laterDay).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("radio").first()).toBeVisible();
  if (capture) await page.screenshot({ path: `${screenshots}/step-3.png`, fullPage: true });

  await page.getByRole("radio").first().click();
  await expect(page.getByRole("heading", { name: "Už jen kontakt" })).toBeVisible();
  if (capture) await page.screenshot({ path: `${screenshots}/step-4.png`, fullPage: true });
}

async function fillContact(page: Page, phone = nextPhone()) {
  await page.getByLabel("Jméno").fill("Playwright Klient");
  await page.getByLabel("Telefon").fill(phone);
  await page.getByRole("checkbox").check();
}

async function finishWizard(page: Page) {
  await page.locator("#booking-form button[type=submit]").click();
  await expect(page.getByRole("heading", { name: "Máte svůj termín." })).toBeVisible();
}

test.describe.serial("veřejný rezervační wizard", () => {
  test("1. plný wizard na 390×844 skončí do 30 sekund", async ({ page }) => {
    const startedAt = performance.now();
    await advanceToContact(page, true);
    await fillContact(page);
    await finishWizard(page);
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${screenshots}/confirmation.png`, fullPage: true });

    const durationMs = performance.now() - startedAt;
    console.info(`FULL_WIZARD_DURATION_MS=${Math.round(durationMs)}`);
    expect(durationMs).toBeLessThan(30_000);
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]+\?new=1$/);
    await expect(page.locator(".qr-code svg")).toBeVisible();
  });

  test("2. zrušení tokenem vrátí slot do dostupnosti", async ({ request }) => {
    const selectedCatalog = await catalog(request);
    const available = await slots(request, selectedCatalog);
    const selected = available.at(-1)!;
    const booking = await createBooking(request, selectedCatalog, selected);

    expect((await slots(request, selectedCatalog)).some(
      (slot) => slot.startsAt === selected.startsAt,
    )).toBeFalsy();
    const cancelled = await request.post(
      `/api/public/booking/${booking.appointment.publicToken}/cancel`,
    );
    expect(cancelled.ok()).toBeTruthy();
    expect((await slots(request, selectedCatalog)).some(
      (slot) => slot.startsAt === selected.startsAt,
    )).toBeTruthy();
  });

  test("3. timezone prohlížeče nemění časy tenanta", async ({ browser, request }) => {
    const selectedCatalog = await catalog(request);
    const expectedSlot = (await slots(request, selectedCatalog))[0]!;
    const context = await browser.newContext({
      timezoneId: "America/New_York",
      viewport: { width: 390, height: 844 },
      baseURL: "http://pepa.localhost:3000",
    });
    const page = await context.newPage();
    await page.goto(
      `/rezervace?barber=${selectedCatalog.barbers[0]!.slug}&service=${
        selectedCatalog.services.find(
          (service) => service.barberId === selectedCatalog.barbers[0]!.id,
        )!.id
      }`,
    );
    await expect(page.getByRole("radio", { name: timeInPrague(expectedSlot.startsAt) })).toBeVisible();
    await context.close();
  });

  test("4. klient bez e-mailu dostane odkaz a může rezervaci zrušit", async ({ page }) => {
    await advanceToContact(page);
    await fillContact(page);
    await finishWizard(page);

    await expect(page).toHaveURL(/\/r\/[A-Za-z0-9_-]+\?new=1$/);
    await expect(page.locator(".management-link code")).toContainText("?new=1");
    await expect(page.locator(".qr-code svg")).toBeVisible();
    await page.goto(page.url().replace("?new=1", ""));
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Zrušit rezervaci" }).click();
    await expect(page.getByRole("heading", { name: "Rezervace je zrušená." })).toBeVisible();
  });

  test("5. konflikt slotu nabídne tři tappable alternativy", async ({ page, request }) => {
    await advanceToContact(page);
    const selectedCatalog = await catalog(request);
    const url = new URL(page.url());
    const barber = selectedCatalog.barbers.find(
      (item) => item.slug === url.searchParams.get("barber"),
    )!;
    const serviceId = url.searchParams.get("service")!;
    const date = url.searchParams.get("date")!;
    const time = url.searchParams.get("time")!;
    const selected = (await slots(request, selectedCatalog, barber.id, serviceId)).find(
      (slot) =>
        dateOfInstantInPrague(slot.startsAt) === date &&
        timeInPrague(slot.startsAt) === time,
    )!;
    await createBooking(request, selectedCatalog, selected);

    await fillContact(page);
    const conflictResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/public/bookings") &&
        response.request().method() === "POST" &&
        response.status() === 409,
    );
    await page.locator("#booking-form button[type=submit]").click();
    const conflict = (await (await conflictResponse).json()) as { code: string };
    expect(["SLOT_INVALID", "SLOT_TAKEN"]).toContain(conflict.code);
    const alternatives = page.locator(".alternatives button");
    await expect(alternatives).toHaveCount(3);
    await alternatives.first().click();
    await expect(page.getByRole("heading", { name: "Máte svůj termín." })).toBeVisible();
  });

  test("6. reload kroku 3 obnoví stav z URL", async ({ page }) => {
    await page.goto("/rezervace");
    await page.locator(".choice-card").filter({ hasText: "Marek" }).click();
    await page.locator(".service-card").filter({ hasText: "Střih" }).first().click();
    await expect(page.getByRole("radio").first()).toBeVisible();
    const before = new URL(page.url());
    await page.reload();
    await expect(page.getByRole("heading", { name: "Kdy se vám to hodí?" })).toBeVisible();
    await expect(page.getByRole("radio").first()).toBeVisible();
    const after = new URL(page.url());
    expect(after.searchParams.get("barber")).toBe(before.searchParams.get("barber"));
    expect(after.searchParams.get("service")).toBe(before.searchParams.get("service"));
    expect(after.searchParams.get("date")).toBe(before.searchParams.get("date"));
    expect(after.searchParams.has("idempotencyKey")).toBeFalsy();
  });

  test("7. přesun rotuje token a starý odkaz vrací 404", async ({ page, request }) => {
    const selectedCatalog = await catalog(request);
    const available = await slots(request, selectedCatalog);
    const selected = available.at(-2)!;
    const booking = await createBooking(request, selectedCatalog, selected);
    const oldToken = booking.appointment.publicToken;

    await page.goto(`/r/${oldToken}`);
    await page.getByRole("button", { name: "Přesunout termín" }).click();
    const choices = page.locator(".reschedule-grid button");
    await expect(choices.first()).toBeVisible();
    await choices.first().click();
    const tokenText = page.locator(".new-token code");
    await expect(tokenText).toContainText("/r/");
    expect(await tokenText.textContent()).not.toContain(oldToken);
    expect((await request.get(`/api/public/booking/${oldToken}`)).status()).toBe(404);
  });

  test("8. axe nemá serious/critical chyby ve 4 krocích ani potvrzení", async ({ page }) => {
    const scan = async () => {
      const result = await new AxeBuilder({ page }).analyze();
      expect(
        result.violations.filter(({ impact }) =>
          impact === "serious" || impact === "critical",
        ),
      ).toEqual([]);
    };

    await page.goto("/rezervace");
    await scan();
    await page.locator(".choice-card").filter({ hasText: "Marek" }).click();
    await scan();
    await page.locator(".service-card").filter({ hasText: "Střih" }).first().click();
    await expect(page.getByRole("radio").first()).toBeVisible();
    await scan();
    await page.getByRole("radio").first().click();
    await scan();
    await fillContact(page);
    await finishWizard(page);
    await scan();
  });

  test("9. token route has no-referrer and noindex hardening", async ({ page, request }) => {
    const selectedCatalog = await catalog(request);
    const booking = await createBooking(
      request,
      selectedCatalog,
      (await slots(request, selectedCatalog)).at(-1)!,
    );
    const response = await request.get(`/r/${booking.appointment.publicToken}`);
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow");

    await page.goto(`/r/${booking.appointment.publicToken}?new=1`);
    const outboundLinks = page.locator('a[href^="tel:"], a[href^="http"]');
    expect(await outboundLinks.count()).toBeGreaterThan(0);
    for (const link of await outboundLinks.all()) {
      await expect(link).toHaveAttribute("rel", /noreferrer/);
    }
  });

  test("10. karta barbera zobrazuje jen den, nikdy konkrétní čas", async ({ page }) => {
    await page.goto("/rezervace");
    const marek = page.locator(".choice-card").filter({ hasText: "Marek" });
    await expect(marek).toContainText(/Volno|Momentálně/);
    await expect(marek).not.toContainText(/\b\d{1,2}:\d{2}\b/);
  });
});
