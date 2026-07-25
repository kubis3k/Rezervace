import { writeAuditLog } from "@/server/audit";
import { withTenantTransaction } from "@/server/db/prisma";

export async function markCriticalNotificationFailure({
  notificationId,
  appointmentId,
  tenantId,
  tenantEmail,
  reason,
}: {
  notificationId: string;
  appointmentId: string;
  tenantId: string;
  tenantEmail: string | null;
  reason: string;
}): Promise<void> {
  console.error("Critical reschedule notification failure", { appointmentId, reason });
  await withTenantTransaction(async (transaction) => {
    await writeAuditLog(transaction, {
      tenantId,
      actorType: "SYSTEM",
      action: "notification.critical_failure",
      entity: "NotificationLog",
      entityId: notificationId,
      diff: { appointmentId, reason },
    });
    if (tenantEmail) {
      await transaction.notificationLog.create({
        data: {
          tenantId,
          channel: "EMAIL",
          template: "tenant_alert",
          recipient: tenantEmail,
          status: "QUEUED",
          errorMessage: `RESCHEDULE_NOTIFICATION_FAILED: ${reason}`,
          scheduledFor: new Date(),
        },
      });
    }
  });
}
