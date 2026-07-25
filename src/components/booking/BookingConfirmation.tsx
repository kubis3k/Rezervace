import QRCode from "qrcode";

import {
  formatDate,
  formatPrice,
  formatTime,
} from "@/lib/format";
import { NoEmailManagement } from "./NoEmailManagement";

type ConfirmationBooking = {
  publicToken: string;
  barberName: string;
  serviceName: string;
  startsAt: string;
  priceCzk: number;
  clientEmail: string | null;
  tenant: {
    name: string;
    timezone: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    mapsUrl: string | null;
    cancelDeadlineHours: number;
    rescheduleDeadlineHours: number;
  };
};

export async function BookingConfirmation({
  booking,
  managementUrl,
}: {
  booking: ConfirmationBooking;
  managementUrl: string;
}) {
  const managementPath = `/r/${booking.publicToken}?new=1`;
  const qrSvg = await QRCode.toString(managementUrl, {
    type: "svg",
    margin: 1,
    color: { dark: "#17130fff", light: "#fffaf2ff" },
  });

  return (
    <main className="confirmation-page">
      <p className="eyebrow">Rezervace je hotová</p>
      <h1>Máte svůj termín.</h1>
      <section className="confirmation-ticket">
        <div>
          <span>Termín</span>
          <strong>{formatDate(booking.startsAt, booking.tenant.timezone)}</strong>
          <b>{formatTime(booking.startsAt, booking.tenant.timezone)}</b>
        </div>
        <dl>
          <div><dt>Barber</dt><dd>{booking.barberName}</dd></div>
          <div><dt>Služba</dt><dd>{booking.serviceName}</dd></div>
          <div><dt>Cena</dt><dd>{formatPrice(booking.priceCzk)}</dd></div>
        </dl>
      </section>

      {!booking.clientEmail ? (
        <NoEmailManagement
          managementPath={managementPath}
          managementUrl={managementUrl}
          publicToken={booking.publicToken}
          qrSvg={qrSvg}
        />
      ) : (
        <p className="success-note">
          Potvrzení a připomínku pošleme na váš e-mail.
        </p>
      )}

      <div className="confirmation-actions">
        <a
          className="primary-cta"
          href={`/api/public/booking/${booking.publicToken}/ics`}
        >
          Přidat do kalendáře
        </a>
      </div>
      <section className="visit-info">
        <h2>Co teď?</h2>
        <p>
          Přijďte prosím pár minut předem. Přesun je online možný do{" "}
          {booking.tenant.rescheduleDeadlineHours} hodin a zrušení do{" "}
          {booking.tenant.cancelDeadlineHours} hodin před termínem.
        </p>
        {booking.tenant.address ? <address>{booking.tenant.address}</address> : null}
        <div>
          {booking.tenant.mapsUrl ? (
            <a href={booking.tenant.mapsUrl} rel="noreferrer noopener">
              Otevřít mapu
            </a>
          ) : null}
          {booking.tenant.phone ? (
            <a href={`tel:${booking.tenant.phone}`} rel="noreferrer noopener">
              Zavolat do salonu
            </a>
          ) : null}
        </div>
      </section>
    </main>
  );
}
