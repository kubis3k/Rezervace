import { render } from "@react-email/render";
import { Link, Text } from "@react-email/components";

import { formatDate, formatPrice, formatTime } from "@/lib/format";
import type { NotificationTemplate, TemplateContext } from "@/lib/notifications/types";
import { EmailLayout } from "./_layout";

export type RenderedTemplate = { subject: string; html: string; text: string };

function label(template: NotificationTemplate): string {
  return ({
    booking_confirmed: "Potvrzení rezervace",
    reminder_24h: "Připomínka rezervace",
    reminder_2h: "Připomínka rezervace",
    booking_cancelled_by_client: "Rezervace zrušena",
    booking_cancelled_by_salon: "Termín byl zrušen",
    booking_rescheduled: "Nový termín rezervace",
    waitlist_offer: "Uvolnil se termín",
    waitlist_expired: "Nabídka termínu vypršela",
    tenant_alert: "Důležité upozornění na rezervaci",
  })[template];
}

function subject(template: NotificationTemplate, context: TemplateContext): string {
  const appointment = context.appointment;
  if (!appointment) return `${label(template)} — ${context.tenant.name}`;
  const date = formatDate(appointment.startsAt, context.tenant.timezone);
  const time = formatTime(appointment.startsAt, context.tenant.timezone);
  if (template === "booking_confirmed") return `Potvrzeno: ${date} v ${time} — ${context.tenant.name}`;
  if (template === "reminder_24h") return `Zítra v ${time} u ${appointment.barberName}`;
  if (template === "reminder_2h") return `Za 2 hodiny — ${time}, ${context.tenant.name}`;
  if (template === "booking_rescheduled") return `Nový termín: ${date} v ${time}`;
  if (template === "booking_cancelled_by_client") return `Zrušeno: ${date} v ${time}`;
  if (template === "booking_cancelled_by_salon") return `Váš termín ${date} byl zrušen`;
  return `${label(template)} — ${context.tenant.name}`;
}

function plainText(template: NotificationTemplate, context: TemplateContext, emailSubject: string): string {
  const appointment = context.appointment;
  const lines = [emailSubject, "", `Dobrý den, ${context.client.name},`];
  if (context.message) lines.push("", context.message);
  if (appointment) {
    lines.push("", `Služba: ${appointment.serviceName}`, `Kdy: ${formatDate(appointment.startsAt, context.tenant.timezone)} v ${formatTime(appointment.startsAt, context.tenant.timezone)}`, `Kdo: ${appointment.barberName}`, `Cena: ${formatPrice(appointment.priceCzk, context.tenant.currency)}`);
  }
  if (context.tenant.address) lines.push(`Kde: ${context.tenant.address}`);
  if (context.tenant.mapsUrl) lines.push(`Mapa: ${context.tenant.mapsUrl}`);
  if (context.tenant.phone) lines.push(`Telefon: ${context.tenant.phone}`);
  if (context.managementUrl) lines.push(`Přesunout / zrušit: ${context.managementUrl}`);
  if (context.tenant.cancellationPolicyText) lines.push(`Storno podmínky: ${context.tenant.cancellationPolicyText}`);
  return lines.join("\n");
}

export async function renderTemplate(template: NotificationTemplate, context: TemplateContext): Promise<RenderedTemplate> {
  const emailSubject = subject(template, context);
  const appointment = context.appointment;
  const html = await render(
    <EmailLayout title={emailSubject} managementUrl={context.managementUrl} phone={context.tenant.phone}>
      <Text>Dobrý den, {context.client.name},</Text>
      {context.message ? <Text>{context.message}</Text> : null}
      {appointment ? <>
        <Text>Služba: {appointment.serviceName}<br />Kdy: {formatDate(appointment.startsAt, context.tenant.timezone)} v {formatTime(appointment.startsAt, context.tenant.timezone)}<br />S kým: {appointment.barberName}<br />Cena: {formatPrice(appointment.priceCzk, context.tenant.currency)}</Text>
      </> : null}
      {context.tenant.address ? <Text>Kde: {context.tenant.address}</Text> : null}
      {context.tenant.mapsUrl ? <Text><Link href={context.tenant.mapsUrl}>Otevřít mapu</Link></Text> : null}
      {context.tenant.cancellationPolicyText ? <Text>Storno podmínky: {context.tenant.cancellationPolicyText}</Text> : null}
    </EmailLayout>,
  );
  return { subject: emailSubject, html, text: plainText(template, context, emailSubject) };
}
