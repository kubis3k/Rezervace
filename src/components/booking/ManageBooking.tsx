"use client";

import { useState } from "react";

import {
  addCalendarDays,
  formatDate,
  formatDateISO,
  formatPrice,
  formatTime,
} from "@/lib/format";
import type { ApiSlot } from "./types";

type ManagedBooking = {
  publicToken: string;
  barberId: string;
  barberName: string;
  serviceId: string;
  serviceName: string;
  startsAt: string;
  status: string;
  priceCzk: number;
  tenant: {
    timezone: string;
    phone: string | null;
    allowClientCancel: boolean;
    allowClientReschedule: boolean;
    cancelDeadlineHours: number;
    rescheduleDeadlineHours: number;
    cancellationPolicyText: string | null;
  };
};

function beforeDeadline(
  startsAt: string,
  hours: number,
): boolean {
  return Date.now() < new Date(startsAt).getTime() - hours * 3_600_000;
}

export function ManageBooking({
  initialBooking,
}: {
  initialBooking: ManagedBooking;
}) {
  const [booking, setBooking] = useState(initialBooking);
  const [busy, setBusy] = useState(false);
  const [rescheduleSlots, setRescheduleSlots] = useState<ApiSlot[] | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const isPast = new Date(booking.startsAt).getTime() <= Date.now();
  const isCancelled = booking.status.startsWith("CANCELLED");
  const canCancel =
    !isPast &&
    !isCancelled &&
    booking.tenant.allowClientCancel &&
    beforeDeadline(
      booking.startsAt,
      booking.tenant.cancelDeadlineHours,
    );
  const canReschedule =
    !isPast &&
    !isCancelled &&
    booking.tenant.allowClientReschedule &&
    beforeDeadline(
      booking.startsAt,
      booking.tenant.rescheduleDeadlineHours,
    );

  const loadReschedule = async () => {
    setBusy(true);
    const today = new Date();
    const fromDate = formatDateISO(today, booking.tenant.timezone);
    const query = new URLSearchParams({
      serviceId: booking.serviceId,
      barberIds: booking.barberId,
      fromDate,
      toDate: addCalendarDays(fromDate, 13),
    });
    const response = await fetch(`/api/public/availability?${query}`);
    const result = (await response.json()) as {
      days?: Record<string, ApiSlot[]>;
    };
    setRescheduleSlots(
      Object.values(result.days ?? {})
        .flat()
        .filter((slot) => slot.startsAt !== booking.startsAt)
        .slice(0, 12),
    );
    setBusy(false);
  };

  const reschedule = async (slot: ApiSlot) => {
    if (busy) return;
    setBusy(true);
    const response = await fetch(
      `/api/public/booking/${booking.publicToken}/reschedule`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barberId: slot.barberId,
          startsAt: slot.startsAt,
        }),
      },
    );
    const result = (await response.json()) as
      | {
          ok: true;
          appointment: {
            publicToken: string;
            startsAt: string;
            status: string;
          };
        }
      | { ok: false; message: string };
    setBusy(false);

    if (result.ok) {
      setNewToken(result.appointment.publicToken);
      setBooking((current) => ({
        ...current,
        publicToken: result.appointment.publicToken,
        startsAt: result.appointment.startsAt,
        status: result.appointment.status,
      }));
      setRescheduleSlots(null);
    }
  };

  return (
    <main className="manage-page">
      <p className="eyebrow">Správa rezervace</p>
      <h1>{isCancelled ? "Rezervace je zrušená." : "Váš termín"}</h1>
      <section className="manage-card">
        <strong>
          {formatDate(booking.startsAt, booking.tenant.timezone)}
        </strong>
        <b>{formatTime(booking.startsAt, booking.tenant.timezone)}</b>
        <dl>
          <div><dt>Barber</dt><dd>{booking.barberName}</dd></div>
          <div><dt>Služba</dt><dd>{booking.serviceName}</dd></div>
          <div><dt>Cena</dt><dd>{formatPrice(booking.priceCzk)}</dd></div>
        </dl>
      </section>

      {newToken ? (
        <section className="new-token" aria-live="polite">
          <h2>Přesun je hotový</h2>
          <p>Starý odkaz už nefunguje. Uložte si nový:</p>
          <code>/r/{newToken}</code>
          <button
            type="button"
            onClick={() =>
              navigator.clipboard.writeText(
                `${window.location.origin}/r/${newToken}`,
              )
            }
          >
            Kopírovat nový odkaz
          </button>
        </section>
      ) : null}

      {!isPast && !isCancelled ? (
        <section className="manage-actions">
          {canReschedule ? (
            <button type="button" disabled={busy} onClick={loadReschedule}>
              Přesunout termín
            </button>
          ) : null}
          {canCancel ? (
            <button
              type="button"
              className="danger-action"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm("Opravdu chcete rezervaci zrušit?")) return;
                setBusy(true);
                const response = await fetch(
                  `/api/public/booking/${booking.publicToken}/cancel`,
                  { method: "POST" },
                );
                if (response.ok) {
                  setBooking((current) => ({
                    ...current,
                    status: "CANCELLED_BY_CLIENT",
                  }));
                }
                setBusy(false);
              }}
            >
              Zrušit rezervaci
            </button>
          ) : null}
          {!canCancel && booking.tenant.phone ? (
            <div className="deadline-message">
              <p>
                Zrušení online je možné do {booking.tenant.cancelDeadlineHours}{" "}
                hodin před termínem.
              </p>
              <a
                className="primary-cta"
                href={`tel:${booking.tenant.phone}`}
                rel="noreferrer noopener"
              >
                Zavolat do salonu
              </a>
            </div>
          ) : null}
        </section>
      ) : null}

      {rescheduleSlots ? (
        <section className="reschedule-grid">
          <h2>Vyberte nový termín</h2>
          {rescheduleSlots.length === 0 ? (
            <p>Momentálně nejsou dostupné jiné termíny.</p>
          ) : (
            <div>
              {rescheduleSlots.map((slot) => (
                <button
                  type="button"
                  key={slot.startsAt}
                  onClick={() => reschedule(slot)}
                >
                  {formatDate(slot.startsAt, booking.tenant.timezone)}
                  <strong>
                    {formatTime(slot.startsAt, booking.tenant.timezone)}
                  </strong>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {isCancelled ? (
        <a className="primary-cta" href="/rezervace">
          Rezervovat nový termín
        </a>
      ) : null}
      {isPast && !isCancelled ? (
        <p className="history-note">Tento termín už proběhl.</p>
      ) : null}
      <section className="policy">
        <strong>Podmínky změn</strong>
        <p>
          {booking.tenant.cancellationPolicyText ??
            "Pokud se nemůžete dostavit, dejte salonu vědět co nejdříve."}
        </p>
      </section>
    </main>
  );
}
