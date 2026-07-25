import type { NotificationChannel, OutboundMessage } from "@/lib/notifications/types";

export class SmsChannel implements NotificationChannel {
  readonly type = "SMS" as const;

  async send(message: OutboundMessage): Promise<{ providerId: string }> {
    void message;
    throw new Error("NotImplementedError: SMS delivery is planned for Phase 9.");
  }
}
