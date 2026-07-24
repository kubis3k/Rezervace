import { createHash } from "node:crypto";

import { addDays, addMinutes, subHours } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import { nanoid } from "nanoid";
import { z } from "zod";
import type { AppointmentSource } from "@prisma/client";

import { resolveAvailability } from "@/lib/availability/resolve";
import { writeAuditLog } from "@/server/audit";
import {
  appointmentDto,
  BookingBusinessError,
  type BookingResult,
  failure,
} from "@/server/booking/errors";
import {
  claimIdempotency,
  completeIdempotency,
  releaseIdempotency,
} from "@/server/booking/idempotency";
import { findAlternatives } from "@/server/booking/alternatives";
import {
  BookingTransactionDeadlockError,
  withSingleDeadlockRetry,
} from "@/server/booking/deadlockRetry";
import { withTenantTransaction } from "@/server/db/prisma";
import { InvalidPhoneError, normalizeCzechPhone } from "@/server/phone";
import type { RateLimiter } from "@/server/rateLimit";
import { requireTenantContext } from "@/server/tenancy/context";

const CONSENT_TERMS_VERSION = "2026-07-24";
const ACTIVE_PHONE_LIMIT_STATUSES = [
  "PENDING_DEPOSIT",
  "CONFIRMED",
  "ARRIVED",
  "COMPLETED",
  "CANCELLED_BY_SALON",
  "NO_SHOW",
] as const;

const bookingInputSchema = z.object({
  barberId: z.string().min(1),
  serviceId: z.string().min(1),
  startsAtIso: z.iso.datetime({ offset: true }),
  clientName: z.string().trim().min(1).max(120),
  clientPhone: z.string().trim().min(1).max(40),
  clientEmail: z.email().optional(),
  clientNote: z.string().trim().max(2_000).optional(),
  idempotencyKey: z.uuid(),
  consentAcknowledged: z.boolean(),
  source: z.enum(["WEB", "ADMIN"]),
});

export type CreateBookingInput = z.input<typeof bookingInputSchema>;

export type CreateBookingOptions = {
  now: Date;
  ipAddress: string;
  ipHashSalt: string;
  rateLimiter: RateLimiter;
  actorId?: string;
  beforeWrite?: () => Promise<void>;
};

function safeValidationFields(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(
    [
      ...new Set(error.issues.map((issue) => String(issue.path[0] ?? "form"))),
    ].map((field) => [field, "Neplatná hodnota."]),
  );
}

function hashIp(ipAddress: string, salt: string): string {
  return createHash("sha256").update(`${ipAddress}:${salt}`).digest("hex");
}

function postgresErrorCode(error: unknown): "23P01" | "40P01" | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  const candidate = error as {
    code?: unknown;
    meta?: unknown;
    message?: unknown;
  };
  const serializedMeta = JSON.stringify(candidate.meta ?? {});

  for (const code of ["23P01", "40P01"] as const) {
    if (
      candidate.code === code ||
      serializedMeta.includes(code) ||
      (typeof candidate.message === "string" &&
        candidate.message.includes(code))
    ) {
      return code;
    }
  }

  return null;
}

class SlotWriteConflictError extends Error {
  constructor() {
    super("Appointment insert lost a concurrent slot race.");
    this.name = "SlotWriteConflictError";
  }
}

async function releaseAfterClaim(tenantId: string, key: string): Promise<void> {
  try {
    await releaseIdempotency(tenantId, key);
  } catch (error) {
    console.error("Failed to release idempotency claim.", error);
  }
}

export async function createBooking(
  rawInput: unknown,
  options: CreateBookingOptions,
): Promise<BookingResult> {
  const parsed = bookingInputSchema.safeParse(rawInput);

  if (!parsed.success) {
    return failure("INVALID_INPUT", "Zkontrolujte zadané údaje.", {
      fields: safeValidationFields(parsed.error),
    });
  }

  const input = parsed.data;

  if (!input.consentAcknowledged) {
    return failure(
      "CONSENT_REQUIRED",
      "Pro vytvoření rezervace je nutný souhlas se zpracováním údajů.",
    );
  }

  const { tenantId } = requireTenantContext();
  const tenant = await withTenantTransaction((transaction) =>
    transaction.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        status: true,
        timezone: true,
        minLeadTimeMinutes: true,
        maxAdvanceDays: true,
      },
    }),
  );

  if (!tenant || tenant.status === "SUSPENDED") {
    return failure("TENANT_SUSPENDED", "Provozovna není dostupná.");
  }

  const ipHash = hashIp(options.ipAddress, options.ipHashSalt);
  const ipAllowed = await options.rateLimiter.consume({
    key: `booking:ip:${ipHash}`,
    limit: 10,
    windowMs: 60_000,
    now: options.now,
  });

  if (!ipAllowed) {
    return failure("RATE_LIMITED", "Příliš mnoho pokusů. Zkuste to později.");
  }

  let phoneE164: string;

  try {
    phoneE164 = normalizeCzechPhone(input.clientPhone);
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return failure("INVALID_PHONE", error.message);
    }
    throw error;
  }

  const recentBookings = await withTenantTransaction((transaction) =>
    transaction.appointment.count({
      where: {
        client: { phoneE164 },
        createdAt: { gt: subHours(options.now, 24) },
        status: { in: [...ACTIVE_PHONE_LIMIT_STATUSES] },
      },
    }),
  );

  if (recentBookings >= 3) {
    return failure(
      "RATE_LIMITED",
      "Pro toto telefonní číslo byl dosažen denní limit.",
    );
  }

  const claim = await claimIdempotency(
    tenantId,
    input.idempotencyKey,
    options.now,
  );

  if (claim.result === "IN_PROGRESS") {
    return failure("BOOKING_IN_PROGRESS", "Rezervace se právě zpracovává.");
  }

  if (claim.result === "ALREADY_DONE") {
    const appointment = await withTenantTransaction((transaction) =>
      transaction.appointment.findUniqueOrThrow({
        where: { id: claim.appointmentId },
      }),
    );
    return {
      ok: true,
      appointment: appointmentDto(appointment),
    };
  }

  try {
    const catalog = await withTenantTransaction(async (transaction) => {
      const [service, barber, assignment] = await Promise.all([
        transaction.service.findUnique({
          where: { id: input.serviceId },
        }),
        transaction.barber.findUnique({
          where: { id: input.barberId },
        }),
        transaction.serviceBarber.findUnique({
          where: {
            serviceId_barberId: {
              serviceId: input.serviceId,
              barberId: input.barberId,
            },
          },
        }),
      ]);

      return { service, barber, assignment };
    });

    if (!catalog.service?.isActive || !catalog.assignment) {
      throw new BookingBusinessError(
        failure("SERVICE_INACTIVE", "Služba není dostupná."),
      );
    }

    if (!catalog.barber?.isActive) {
      throw new BookingBusinessError(
        failure("BARBER_INACTIVE", "Barber není dostupný."),
      );
    }

    const service = catalog.service;
    const assignment = catalog.assignment;
    const startsAt = new Date(input.startsAtIso);
    const earliestStart = addMinutes(options.now, tenant.minLeadTimeMinutes);
    const latestStart = addDays(options.now, tenant.maxAdvanceDays);

    if (startsAt < earliestStart) {
      throw new BookingBusinessError(
        failure("LEAD_TIME_VIOLATION", "Termín je příliš brzy."),
      );
    }

    if (startsAt > latestStart) {
      throw new BookingBusinessError(
        failure("HORIZON_VIOLATION", "Termín je mimo rezervační horizont."),
      );
    }

    const localDate = formatInTimeZone(startsAt, tenant.timezone, "yyyy-MM-dd");
    const availability = await resolveAvailability({
      tenantId,
      serviceId: input.serviceId,
      barberIds: [input.barberId],
      fromDate: localDate,
      toDate: localDate,
      now: options.now,
    });
    const requestedSlot = (availability.days[localDate] ?? []).find(
      (slot) =>
        slot.barberId === input.barberId &&
        slot.startsAt.getTime() === startsAt.getTime(),
    );

    if (!requestedSlot) {
      const alternatives = await findAlternatives(
        tenantId,
        input.serviceId,
        input.barberId,
        startsAt,
        options.now,
      );
      throw new BookingBusinessError(
        failure("SLOT_INVALID", "Vybraný termín už není dostupný.", {
          alternatives,
        }),
      );
    }

    const durationMinutes =
      assignment.durationMinutes ?? service.durationMinutes;
    const priceCzk = assignment.priceCzk ?? service.priceCzk;
    const endsAt = addMinutes(startsAt, durationMinutes);
    const blockedUntil = addMinutes(endsAt, service.bufferMinutes);

    await options.beforeWrite?.();

    const writeAppointment = async () => {
      try {
        return await withTenantTransaction(async (transaction) => {
          const client = await transaction.client.upsert({
            where: {
              tenantId_phoneE164: {
                tenantId,
                phoneE164,
              },
            },
            create: {
              tenantId,
              phoneE164,
              name: input.clientName,
              email: input.clientEmail,
              note: input.clientNote,
            },
            update: {},
          });

          if (client.isBlocked) {
            throw new BookingBusinessError(
              failure("CLIENT_BLOCKED", "Rezervaci nelze vytvořit."),
            );
          }

          let created;

          try {
            created = await transaction.appointment.create({
              data: {
                tenantId,
                barberId: input.barberId,
                serviceId: input.serviceId,
                clientId: client.id,
                startsAt,
                endsAt,
                blockedUntil,
                status: "CONFIRMED",
                source: input.source as AppointmentSource,
                serviceNameSnapshot: service.name,
                durationMinutes,
                priceCzk,
                clientNote: input.clientNote,
                publicToken: nanoid(32),
              },
            });
          } catch (error) {
            const code = postgresErrorCode(error);

            if (code === "23P01") {
              throw new SlotWriteConflictError();
            }
            throw error;
          }

          await writeAuditLog(transaction, {
            tenantId,
            actorType: input.source === "ADMIN" ? "USER" : "CLIENT",
            actorId: options.actorId,
            action: "appointment.created",
            entity: "Appointment",
            entityId: created.id,
            ipHash,
            diff: {
              consentAcknowledgedAt: options.now.toISOString(),
              consentTermsVersion: CONSENT_TERMS_VERSION,
            },
          });

          const notificationDefinitions = [
            { template: "booking_confirmed", scheduledFor: options.now },
            {
              template: "reminder_24h",
              scheduledFor: subHours(startsAt, 24),
            },
            {
              template: "reminder_2h",
              scheduledFor: subHours(startsAt, 2),
            },
          ];

          await transaction.notificationLog.createMany({
            data: notificationDefinitions.map(({ template, scheduledFor }) => {
              const noRecipient = !input.clientEmail;
              const scheduledInPast =
                template !== "booking_confirmed" && scheduledFor <= options.now;

              return {
                tenantId,
                appointmentId: created.id,
                channel: "EMAIL" as const,
                template,
                recipient: input.clientEmail ?? null,
                status:
                  noRecipient || scheduledInPast
                    ? ("SKIPPED" as const)
                    : ("QUEUED" as const),
                errorMessage: noRecipient
                  ? "NO_RECIPIENT"
                  : scheduledInPast
                    ? "SCHEDULE_IN_PAST"
                    : null,
                scheduledFor,
              };
            }),
          });

          await completeIdempotency(
            transaction,
            tenantId,
            input.idempotencyKey,
            created.id,
          );

          return created;
        });
      } catch (error) {
        if (postgresErrorCode(error) === "40P01") {
          throw new BookingTransactionDeadlockError(error);
        }
        throw error;
      }
    };
    const appointment = await withSingleDeadlockRetry(writeAppointment, {
      operation: "createBooking",
      tenantId,
      barberId: input.barberId,
      serviceId: input.serviceId,
      startsAt: startsAt.toISOString(),
      idempotencyKey: input.idempotencyKey,
    });

    return {
      ok: true,
      appointment: appointmentDto(appointment),
    };
  } catch (error) {
    await releaseAfterClaim(tenantId, input.idempotencyKey);

    if (error instanceof BookingBusinessError) {
      return error.failure;
    }

    if (error instanceof SlotWriteConflictError) {
      const startsAt = new Date(input.startsAtIso);
      const alternatives = await findAlternatives(
        tenantId,
        input.serviceId,
        input.barberId,
        startsAt,
        options.now,
      );
      return failure("SLOT_TAKEN", "Termín právě obsadil jiný klient.", {
        alternatives,
      });
    }

    console.error("Unexpected createBooking failure.", error);
    throw new Error("Rezervaci se nepodařilo vytvořit.");
  }
}
