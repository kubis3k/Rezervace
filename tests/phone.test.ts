import { describe, expect, it } from "vitest";

import {
  InvalidPhoneError,
  normalizeCzechPhone,
} from "@/server/phone";

describe("normalizeCzechPhone", () => {
  it.each([
    "777123456",
    "+420777123456",
    "00420 777 123 456",
    "777 123 456",
    "+420 777-123-456",
  ])("normalizes %s", (input) => {
    expect(normalizeCzechPhone(input)).toBe("+420777123456");
  });

  it.each([
    "12345",
    "abc",
    "+999777123456",
    "",
    "+420777123",
  ])("rejects %s", (input) => {
    expect(() => normalizeCzechPhone(input)).toThrow(InvalidPhoneError);
  });
});
