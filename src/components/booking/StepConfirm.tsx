"use client";

import { useState } from "react";

import {
  formatDate,
  formatPrice,
  formatTime,
} from "@/lib/format";
import type {
  BarberOption,
  ServiceOption,
  TenantBrand,
} from "./types";

export type ConfirmValues = {
  clientName: string;
  clientPhone: string;
  clientEmail?: string;
  clientNote?: string;
  consentAcknowledged: boolean;
};

export function StepConfirm({
  tenant,
  barber,
  service,
  startsAt,
  submitting,
  serverFields,
  consentError,
  onEdit,
  onSubmit,
}: {
  tenant: TenantBrand;
  barber: BarberOption;
  service: ServiceOption;
  startsAt: string;
  submitting: boolean;
  serverFields: Record<string, string>;
  consentError: boolean;
  onEdit: (step: 1 | 2 | 3) => void;
  onSubmit: (values: ConfirmValues) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const allErrors = { ...errors, ...serverFields };
  const validate = (field: HTMLInputElement) => {
    let message = "";
    if (field.required && !field.value.trim()) {
      message = "Toto pole je povinné.";
    } else if (field.name === "clientPhone") {
      const digits = field.value.replace(/\D/g, "");
      if (digits.length < 9) message = "Telefon musí mít alespoň 9 číslic.";
    } else if (field.name === "clientEmail" && field.value && !field.validity.valid) {
      message = "Zadejte platný e-mail.";
    }
    setErrors((current) => ({ ...current, [field.name]: message }));
  };

  return (
    <div className="confirm-step">
      <div className="editable-recap">
        <button type="button" onClick={() => onEdit(1)}>
          <span>Barber</span>
          <strong>{barber.displayName}</strong>
        </button>
        <button type="button" onClick={() => onEdit(2)}>
          <span>Služba</span>
          <strong>
            {service.name} · {formatPrice(service.priceCzk, tenant.currency)}
          </strong>
        </button>
        <button type="button" onClick={() => onEdit(3)}>
          <span>Termín</span>
          <strong>
            {formatDate(startsAt, tenant.timezone)} ·{" "}
            {formatTime(startsAt, tenant.timezone)}
          </strong>
        </button>
      </div>

      <form
        id="booking-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const values: ConfirmValues = {
            clientName: String(form.get("clientName") ?? "").trim(),
            clientPhone: String(form.get("clientPhone") ?? "").trim(),
            clientEmail:
              String(form.get("clientEmail") ?? "").trim() || undefined,
            clientNote:
              String(form.get("clientNote") ?? "").trim() || undefined,
            consentAcknowledged: form.get("consentAcknowledged") === "on",
          };
          const nextErrors: Record<string, string> = {};
          if (!values.clientName) nextErrors.clientName = "Zadejte své jméno.";
          if (values.clientPhone.replace(/\D/g, "").length < 9) {
            nextErrors.clientPhone = "Telefon musí mít alespoň 9 číslic.";
          }
          setErrors(nextErrors);
          if (Object.keys(nextErrors).length === 0) onSubmit(values);
        }}
      >
        <label>
          Jméno
          <input
            name="clientName"
            autoComplete="name"
            required
            onBlur={(event) => validate(event.currentTarget)}
            aria-invalid={Boolean(allErrors.clientName)}
          />
          {allErrors.clientName ? <small>{allErrors.clientName}</small> : null}
        </label>
        <label>
          Telefon
          <input
            name="clientPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            onBlur={(event) => validate(event.currentTarget)}
            aria-invalid={Boolean(allErrors.clientPhone)}
          />
          {allErrors.clientPhone ? <small>{allErrors.clientPhone}</small> : null}
        </label>
        <label>
          E-mail <em>nepovinný</em>
          <input
            name="clientEmail"
            type="email"
            autoComplete="email"
            onBlur={(event) => validate(event.currentTarget)}
            aria-invalid={Boolean(allErrors.clientEmail)}
          />
          <span>
            Pošleme potvrzení a připomínku. Bez e-mailu dostaneš odkaz na
            správu rezervace jen tady na obrazovce.
          </span>
          {allErrors.clientEmail ? <small>{allErrors.clientEmail}</small> : null}
        </label>
        <details>
          <summary>Přidat poznámku</summary>
          <label>
            Poznámka
            <textarea name="clientNote" rows={3} maxLength={2_000} />
          </label>
        </details>
        <div className="policy">
          <strong>Podmínky zrušení</strong>
          <p>
            {tenant.cancellationPolicyText ??
              `Rezervaci lze online zrušit nejpozději ${tenant.cancelDeadlineHours} hodiny před termínem.`}
          </p>
        </div>
        <label className={consentError ? "consent error" : "consent"}>
          <input name="consentAcknowledged" type="checkbox" />
          <span>Souhlasím se zpracováním údajů pro vyřízení rezervace.</span>
        </label>
        {consentError ? (
          <p className="field-error" aria-live="polite">
            Pro rezervaci je potřeba potvrdit souhlas.
          </p>
        ) : null}
        <button className="primary-cta" type="submit" disabled={submitting}>
          {submitting ? (
            <span className="button-spinner">Rezervuji…</span>
          ) : (
            `Rezervovat na ${formatDate(startsAt, tenant.timezone)} v ${formatTime(startsAt, tenant.timezone)}`
          )}
        </button>
      </form>
    </div>
  );
}

