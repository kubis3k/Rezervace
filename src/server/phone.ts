import { parsePhoneNumberFromString } from "libphonenumber-js";

export class InvalidPhoneError extends Error {
  constructor() {
    super("Telefonní číslo není platné.");
    this.name = "InvalidPhoneError";
  }
}

export function normalizeCzechPhone(value: string): string {
  const normalizedPrefix = value.trim().replace(/^00/, "+");
  const phone = parsePhoneNumberFromString(normalizedPrefix, "CZ");

  if (!phone?.isValid()) {
    throw new InvalidPhoneError();
  }

  return phone.number;
}
