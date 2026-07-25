"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import {
  addCalendarDays,
  formatDateISO,
  formatTime,
} from "@/lib/format";
import {
  deriveWizardStep,
  readWizardSelection,
  updateWizardUrl,
  type WizardStep,
} from "@/lib/wizardState";
import { AlternativesPrompt } from "./AlternativesPrompt";
import { ProgressIndicator } from "./ProgressIndicator";
import { StepBarber } from "./StepBarber";
import { StepConfirm, type ConfirmValues } from "./StepConfirm";
import { StepService } from "./StepService";
import { StepTime } from "./StepTime";
import { StickyRecapBar } from "./StickyRecapBar";
import type {
  ApiSlot,
  BarberOption,
  PublicCatalog,
  ServiceOption,
} from "./types";

type BookingFailure = {
  ok: false;
  code: string;
  message: string;
  fields?: Record<string, string>;
  alternatives?: ApiSlot[];
};

export function BookingWizard({ catalog }: { catalog: PublicCatalog }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selection = readWizardSelection(searchParams);
  const step = deriveWizardStep(selection);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [days, setDays] = useState<Record<string, ApiSlot[]>>({});
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<BookingFailure | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const barber = catalog.barbers.find(
    (item) => item.slug === selection.barber,
  );
  const services = useMemo(
    () =>
      barber
        ? catalog.services.filter((service) => service.barberId === barber.id)
        : [],
    [barber, catalog.services],
  );
  const service = services.find((item) => item.id === selection.service);
  const selectedSlot = useMemo(
    () =>
      selection.date && selection.time
        ? (days[selection.date] ?? []).find(
            (slot) =>
              formatTime(slot.startsAt, catalog.tenant.timezone) ===
              selection.time,
          )
        : undefined,
    [catalog.tenant.timezone, days, selection.date, selection.time],
  );
  const isSlotConflict =
    failure?.code === "SLOT_TAKEN" || failure?.code === "SLOT_INVALID";

  const replace = (
    updates: Partial<
      Record<"barber" | "service" | "date" | "time", string | null>
    >,
  ) => {
    router.replace(updateWizardUrl(pathname, searchParams, updates), {
      scroll: false,
    });
  };

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (!barber || !service) {
      setDays({});
      return;
    }

    const controller = new AbortController();
    const today = new Date();
    const fromDate = formatDateISO(today, catalog.tenant.timezone);
    const toDate = addCalendarDays(fromDate, 13);
    const query = new URLSearchParams({
      serviceId: service.id,
      barberIds: barber.id,
      fromDate,
      toDate,
    });
    setLoading(true);
    fetch(`/api/public/availability?${query}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Availability request failed");
        return response.json() as Promise<{ days: Record<string, ApiSlot[]> }>;
      })
      .then(({ days: loadedDays }) => {
        setDays(loadedDays);
        if (!selection.date) {
          const firstAvailable = Object.entries(loadedDays).find(
            ([, slots]) => slots.length > 0,
          )?.[0];
          if (firstAvailable) replace({ date: firstAvailable, time: null });
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setFailure({
          ok: false,
          code: "AVAILABILITY_ERROR",
          message: "Termíny se nepodařilo načíst. Zkuste to znovu.",
        });
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
    // URL replacement must not restart a request for the same barber/service.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barber?.id, service?.id, catalog.tenant.timezone]);

  const chooseBarber = (next: BarberOption) => {
    setFailure(null);
    replace({
      barber: next.slug,
      service: null,
      date: null,
      time: null,
    });
  };
  const chooseService = (next: ServiceOption) => {
    setFailure(null);
    replace({ service: next.id, date: null, time: null });
  };
  const chooseSlot = (slot: ApiSlot) => {
    const nextBarber = catalog.barbers.find(({ id }) => id === slot.barberId);
    replace({
      ...(nextBarber ? { barber: nextBarber.slug } : {}),
      date: formatDateISO(slot.startsAt, catalog.tenant.timezone),
      time: formatTime(slot.startsAt, catalog.tenant.timezone),
    });
  };
  const submit = async (values: ConfirmValues, slot = selectedSlot) => {
    if (!barber || !service || !slot || submitting) return;
    setSubmitting(true);
    setFailure(null);

    try {
      const response = await fetch("/api/public/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: slot.barberId,
          serviceId: service.id,
          startsAtIso: slot.startsAt,
          ...values,
          idempotencyKey,
          source: "WEB",
        }),
      });
      const result = (await response.json()) as
        | { ok: true; appointment: { publicToken: string } }
        | BookingFailure;

      if (result.ok) {
        router.replace(
          `/rezervace/hotovo?token=${encodeURIComponent(result.appointment.publicToken)}`,
        );
        return;
      }
      setFailure(result);
    } finally {
      setSubmitting(false);
    }
  };

  const title: Record<WizardStep, string> = {
    1: "Kdo se o vás postará?",
    2: "Co si dáte?",
    3: "Kdy se vám to hodí?",
    4: "Už jen kontakt",
  };

  return (
    <main className="wizard-shell">
      <ProgressIndicator step={step} />
      <header className="step-heading">
        <p>Krok {step} ze 4</p>
        <h1 ref={headingRef} tabIndex={-1}>
          {title[step]}
        </h1>
      </header>

      {step === 1 ? (
        <StepBarber
          barbers={catalog.barbers}
          timezone={catalog.tenant.timezone}
          onSelect={chooseBarber}
        />
      ) : null}
      {step === 2 && barber ? (
        <StepService
          services={services}
          currency={catalog.tenant.currency}
          onSelect={chooseService}
        />
      ) : null}
      {step === 3 && barber && service ? (
        <StepTime
          days={days}
          selectedDate={selection.date}
          selectedTime={selection.time}
          timezone={catalog.tenant.timezone}
          loading={loading}
          onDate={(date) => replace({ date, time: null })}
          onTime={chooseSlot}
        />
      ) : null}
      {step === 4 && barber && service && selectedSlot ? (
        <StepConfirm
          tenant={catalog.tenant}
          barber={barber}
          service={service}
          startsAt={selectedSlot.startsAt}
          submitting={submitting}
          serverFields={failure?.fields ?? {}}
          consentError={failure?.code === "CONSENT_REQUIRED"}
          onEdit={(editStep) => {
            if (editStep === 1) {
              replace({ barber: null, service: null, date: null, time: null });
            } else if (editStep === 2) {
              replace({ service: null, date: null, time: null });
            } else {
              replace({ time: null });
            }
          }}
          onSubmit={submit}
        />
      ) : null}

      {failure && !isSlotConflict ? (
        <p className="form-error" aria-live="polite">
          {failure.message}
        </p>
      ) : null}
      {isSlotConflict && failure?.alternatives ? (
        <AlternativesPrompt
          alternatives={failure.alternatives}
          barbers={catalog.barbers}
          timezone={catalog.tenant.timezone}
          onSelect={(slot) => {
            chooseSlot(slot);
            const form = document.querySelector<HTMLFormElement>("#booking-form");
            if (!form) return;
            const data = new FormData(form);
            void submit(
              {
                clientName: String(data.get("clientName") ?? ""),
                clientPhone: String(data.get("clientPhone") ?? ""),
                clientEmail: String(data.get("clientEmail") ?? "") || undefined,
                clientNote: String(data.get("clientNote") ?? "") || undefined,
                consentAcknowledged:
                  data.get("consentAcknowledged") === "on",
              },
              slot,
            );
          }}
        />
      ) : null}

      <StickyRecapBar
        barber={barber?.displayName}
        service={service?.name}
        price={service?.priceCzk}
        currency={catalog.tenant.currency}
        onAction={
          step === 4
            ? () => document.querySelector<HTMLButtonElement>("#booking-form button[type=submit]")?.click()
            : undefined
        }
      />
    </main>
  );
}
