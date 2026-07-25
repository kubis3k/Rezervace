import { NextResponse } from "next/server";
import { Webhook } from "svix";

import { systemPrisma, withTenantTransaction } from "@/server/db/prisma";
import { runWithTenantContext } from "@/server/tenancy/context";

type ResendEvent = { type: string; data: { email_id?: string; bounce?: { type?: string } } };

export async function POST(request: Request): Promise<NextResponse> {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return new NextResponse("Webhook is not configured", { status: 503 });
  const payload = await request.text();
  let event: ResendEvent;
  try {
    event = new Webhook(secret).verify(payload, {
      "svix-id": request.headers.get("svix-id") ?? "",
      "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
      "svix-signature": request.headers.get("svix-signature") ?? "",
    }) as ResendEvent;
  } catch {
    console.warn("Rejected an invalid Resend webhook signature.");
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const providerId = event.data.email_id;
  if (!providerId) return NextResponse.json({ ignored: true });
  const log = await systemPrisma.notificationLog.findFirst({
    where: { providerId },
    select: { id: true, tenantId: true, appointmentId: true },
  });
  if (!log) return NextResponse.json({ ignored: true });
  await runWithTenantContext({ tenantId: log.tenantId, tenantSlug: "webhook" }, async () => {
    await withTenantTransaction(async (transaction) => {
      if (event.type === "email.delivered") {
        await transaction.notificationLog.updateMany({ where: { id: log.id, status: "SENT" }, data: { status: "DELIVERED" } });
        return;
      }
      if (event.type === "email.complained") {
        await transaction.notificationLog.update({ where: { id: log.id }, data: { status: "COMPLAINED" } });
        if (log.appointmentId) {
          const appointment = await transaction.appointment.findUnique({ where: { id: log.appointmentId }, select: { clientId: true } });
          if (appointment) await transaction.client.update({ where: { id: appointment.clientId }, data: { emailComplainedAt: new Date() } });
        }
        return;
      }
      if (event.type === "email.bounced" && event.data.bounce?.type === "Permanent") {
        await transaction.notificationLog.update({ where: { id: log.id }, data: { status: "BOUNCED" } });
        if (log.appointmentId) {
          const appointment = await transaction.appointment.findUnique({ where: { id: log.appointmentId }, select: { clientId: true } });
          if (appointment) await transaction.client.update({ where: { id: appointment.clientId }, data: { emailInvalidAt: new Date() } });
        }
      }
    });
  });
  return NextResponse.json({ received: true });
}
