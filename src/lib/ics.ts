type CalendarEvent = {
  appointmentId: string;
  domain: string;
  startsAt: Date;
  endsAt: Date;
  serviceName: string;
  barberName: string;
  location?: string | null;
  organizerEmail?: string | null;
  managementUrl: string;
};

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function utcStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const segments: string[] = [];
  let current = "";
  let byteLimit = 75;

  for (const character of line) {
    const candidate = current + character;
    if (encoder.encode(candidate).length > byteLimit) {
      segments.push(current);
      current = ` ${character}`;
      byteLimit = 75;
    } else {
      current = candidate;
    }
  }
  if (current) segments.push(current);
  return segments.join("\r\n");
}

export function createIcs(event: CalendarEvent): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Barber SaaS//Reservation//CS",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeText(`${event.appointmentId}@${event.domain}`)}`,
    `DTSTAMP:${utcStamp(new Date())}`,
    `DTSTART:${utcStamp(event.startsAt)}`,
    `DTEND:${utcStamp(event.endsAt)}`,
    `SUMMARY:${escapeText(`${event.serviceName} — ${event.barberName}`)}`,
    event.location ? `LOCATION:${escapeText(event.location)}` : null,
    `DESCRIPTION:${escapeText(`Správa rezervace: ${event.managementUrl}`)}`,
    event.organizerEmail
      ? `ORGANIZER:mailto:${event.organizerEmail}`
      : null,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter((line): line is string => Boolean(line));

  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

