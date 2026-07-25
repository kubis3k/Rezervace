import type { NotificationLog } from "@prisma/client";

import { isTransientNotificationError, retryAfterFromError, retryDelayMilliseconds } from "@/lib/notifications/backoff";
import { EmailChannel } from "@/lib/notifications/channels/EmailChannel";
import { NotificationService } from "@/lib/notifications/NotificationService";
import { type NotificationChannel, type NotificationTemplate, type TemplateContext } from "@/lib/notifications/types";
import { systemPrisma, withTenantTransaction } from "@/server/db/prisma";
import { markCriticalNotificationFailure } from "@/server/notifications/markCriticalFailure";
import { runWithTenantContext } from "@/server/tenancy/context";

const ACTIVE_APPOINTMENT_STATUSES = ["CONFIRMED", "ARRIVED", "COMPLETED"] as const;
const REMINDER_TEMPLATES = new Set(["reminder_24h", "reminder_2h"]);

type ClaimedLog = Pick<NotificationLog, "id" | "tenantId" | "attemptCount">;
type DispatcherOptions = {
  now?: Date;
  limit?: number;
  channel?: NotificationChannel;
};

async function claimForTenant(now: Date, limit: number): Promise<ClaimedLog[]> {
  return withTenantTransaction((transaction) =>
    transaction.$queryRaw<ClaimedLog[]>`
      WITH candidates AS (
        SELECT id
        FROM "NotificationLog"
        WHERE (
          (status = 'QUEUED'::"NotificationStatus"
            AND "scheduledFor" <= ${now}
            AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now}))
          OR (status = 'SENDING'::"NotificationStatus"
            AND "claimedAt" <= ${new Date(now.getTime() - 15 * 60_000)})
        )
        ORDER BY "scheduledFor" ASC NULLS LAST
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      )
      UPDATE "NotificationLog"
      SET status = 'SENDING'::"NotificationStatus",
          "claimedAt" = ${now},
          "nextAttemptAt" = NULL,
          "attemptCount" = "attemptCount" + 1
      WHERE id IN (SELECT id FROM candidates)
      RETURNING id, "tenantId", "attemptCount"
    `,
  );
}

function managementUrl(token: string, customDomain: string | null): string {
  const base = customDomain
    ? `https://${customDomain}`
    : (process.env.PUBLIC_APP_URL ?? "http://localhost:3000");
  return `${base.replace(/\/$/, "")}/r/${token}`;
}

async function markSkipped(id: string, errorMessage: string): Promise<void> {
  await withTenantTransaction((transaction) =>
    transaction.notificationLog.update({
      where: { id },
      data: { status: "SKIPPED", errorMessage, claimedAt: null },
    }),
  );
}

async function processClaim(
  claimed: ClaimedLog,
  service: NotificationService,
  now: Date,
): Promise<"sent" | "skipped" | "failed" | "retry"> {
  const log = await withTenantTransaction((transaction) =>
    transaction.notificationLog.findUnique({
      where: { id: claimed.id },
      include: {
        tenant: true,
        appointment: { include: { client: true, barber: true } },
      },
    }),
  );
  if (!log || log.status !== "SENDING") return "skipped";
  if (!log.recipient) {
    await markSkipped(log.id, "NO_RECIPIENT");
    return "skipped";
  }

  const appointment = log.appointment;
  const requiresActiveAppointment = ![
    "booking_cancelled_by_client",
    "booking_cancelled_by_salon",
    "tenant_alert",
    "waitlist_offer",
    "waitlist_expired",
  ].includes(log.template);
  if (requiresActiveAppointment && (!appointment || !(ACTIVE_APPOINTMENT_STATUSES as readonly string[]).includes(appointment.status))) {
    await markSkipped(log.id, "APPOINTMENT_CANCELLED");
    return "skipped";
  }
  if (appointment?.client.emailComplainedAt) {
    await markSkipped(log.id, "COMPLAINED");
    return "skipped";
  }
  if (appointment?.client.emailInvalidAt) {
    await markSkipped(log.id, "EMAIL_INVALID");
    return "skipped";
  }
  if (appointment && REMINDER_TEMPLATES.has(log.template) && appointment.startsAt <= now) {
    await markSkipped(log.id, "SCHEDULE_IN_PAST");
    return "skipped";
  }

  const context: TemplateContext = {
    tenant: {
      name: log.tenant.name,
      timezone: log.tenant.timezone,
      currency: log.tenant.currency,
      address: log.tenant.address,
      phone: log.tenant.phone,
      email: log.tenant.email,
      mapsUrl: log.tenant.mapsUrl,
      cancellationPolicyText: log.tenant.cancellationPolicyText,
    },
    client: { name: appointment?.client.name ?? log.tenant.name, phone: appointment?.client.phoneE164 ?? null },
    appointment: appointment ? {
      id: appointment.id,
      startsAt: appointment.startsAt,
      serviceName: appointment.serviceNameSnapshot,
      priceCzk: appointment.priceCzk,
      barberName: appointment.barber.displayName,
      publicToken: appointment.publicToken,
    } : undefined,
    managementUrl: appointment ? managementUrl(appointment.publicToken, log.tenant.customDomain) : undefined,
    message: log.template === "tenant_alert" ? log.errorMessage ?? undefined : undefined,
  };

  try {
    const result = await service.dispatch({
      channel: log.channel,
      template: log.template as NotificationTemplate,
      context,
      recipient: log.recipient,
      idempotencyKey: log.id,
    });
    await withTenantTransaction((transaction) =>
      transaction.notificationLog.update({
        where: { id: log.id },
        data: { status: "SENT", providerId: result.providerId, sentAt: now, claimedAt: null },
      }),
    );
    return "sent";
  } catch (error) {
    const delay = isTransientNotificationError(error) && log.attemptCount < 3
      ? retryDelayMilliseconds(log.attemptCount, Math.random, retryAfterFromError(error))
      : undefined;
    if (delay !== undefined) {
      await withTenantTransaction((transaction) => transaction.notificationLog.update({
        where: { id: log.id },
        data: { status: "QUEUED", nextAttemptAt: new Date(now.getTime() + delay), claimedAt: null, errorMessage: error instanceof Error ? error.message : "Transient notification error" },
      }));
      return "retry";
    }
    const reason = error instanceof Error ? error.message : "Permanent notification error";
    await withTenantTransaction(async (transaction) => {
      await transaction.notificationLog.update({ where: { id: log.id }, data: { status: "FAILED", errorMessage: reason, claimedAt: null } });
      if (appointment && !isTransientNotificationError(error)) {
        await transaction.client.update({ where: { id: appointment.clientId }, data: { emailInvalidAt: now } });
      }
    });
    if (log.template === "booking_rescheduled" && appointment) {
      await markCriticalNotificationFailure({ notificationId: log.id, appointmentId: appointment.id, tenantId: log.tenantId, tenantEmail: log.tenant.email, reason });
    }
    return "failed";
  }
}

export async function dispatchDueNotifications(options: DispatcherOptions = {}): Promise<Record<string, number>> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? 50;
  const channel = options.channel ?? EmailChannel.fromEnvironment();
  const service = new NotificationService([channel]);
  const result = { claimed: 0, sent: 0, skipped: 0, failed: 0, retry: 0 };
  const tenants = await systemPrisma.tenant.findMany({ select: { id: true, slug: true } });
  for (const tenant of tenants) {
    if (result.claimed >= limit) break;
    const claimed = await runWithTenantContext({ tenantId: tenant.id, tenantSlug: tenant.slug }, () => claimForTenant(now, limit - result.claimed));
    result.claimed += claimed.length;
    for (const entry of claimed) {
      const outcome = await runWithTenantContext({ tenantId: tenant.id, tenantSlug: tenant.slug }, () => processClaim(entry, service, now));
      result[outcome] += 1;
    }
  }
  return result;
}
