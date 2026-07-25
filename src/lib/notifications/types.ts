import type { NotificationChannelType } from "@prisma/client";

export type NotificationTemplate =
  | "booking_confirmed"
  | "reminder_24h"
  | "reminder_2h"
  | "booking_cancelled_by_client"
  | "booking_cancelled_by_salon"
  | "booking_rescheduled"
  | "waitlist_offer"
  | "waitlist_expired"
  | "tenant_alert";

export type OutboundMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  fromName: string;
  idempotencyKey: string;
  headers?: Record<string, string>;
};

export interface NotificationChannel {
  readonly type: NotificationChannelType;
  send(message: OutboundMessage): Promise<{ providerId: string }>;
}

export type TemplateContext = {
  tenant: {
    name: string;
    timezone: string;
    currency: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    mapsUrl: string | null;
    cancellationPolicyText: string | null;
  };
  client: { name: string; phone: string | null };
  appointment?: {
    id: string;
    startsAt: Date;
    serviceName: string;
    priceCzk: number;
    barberName: string;
    publicToken: string;
  };
  managementUrl?: string;
  message?: string;
};

export class NotificationSendError extends Error {
  constructor(
    message: string,
    readonly kind: "permanent" | "transient",
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "NotificationSendError";
  }
}
