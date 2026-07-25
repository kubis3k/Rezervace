const csDateFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat("cs-CZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  });

export function formatTime(
  utc: Date | string,
  timeZone: string,
): string {
  return new Intl.DateTimeFormat("cs-CZ", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(utc));
}

export function formatDate(
  utc: Date | string,
  timeZone: string,
): string {
  return csDateFormatter(timeZone).format(new Date(utc));
}

export function formatShortDate(
  utc: Date | string,
  timeZone: string,
): string {
  return new Intl.DateTimeFormat("cs-CZ", {
    weekday: "short",
    day: "numeric",
    month: "numeric",
    timeZone,
  }).format(new Date(utc));
}

export function formatCalendarDate(dateISO: string): string {
  return new Intl.DateTimeFormat("cs-CZ", {
    weekday: "short",
    day: "numeric",
    month: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${dateISO}T12:00:00.000Z`));
}

export function formatDateISO(
  utc: Date | string,
  timeZone: string,
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  }).formatToParts(new Date(utc));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function addCalendarDays(
  dateISO: string,
  days: number,
): string {
  const date = new Date(`${dateISO}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function formatPrice(
  priceCzk: number,
  currency = "CZK",
): string {
  return new Intl.NumberFormat("cs-CZ", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(priceCzk);
}

export function formatDateTime(
  utc: Date | string,
  timeZone: string,
): string {
  return `${formatDate(utc, timeZone)} v ${formatTime(utc, timeZone)}`;
}
