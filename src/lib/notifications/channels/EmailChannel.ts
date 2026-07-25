import { Resend } from "resend";

import { NotificationSendError, type NotificationChannel, type OutboundMessage } from "@/lib/notifications/types";

function retryAfterMilliseconds(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1_000 : undefined;
}

function classifyError(error: { statusCode?: number | null; message?: string; name?: string; headers?: unknown }): NotificationSendError {
  const status = error.statusCode ?? undefined;
  const message = error.message ?? error.name ?? "Resend rejected the email.";
  if (status === 429 || (status !== undefined && status >= 500)) {
    const headers = error.headers as Record<string, unknown> | undefined;
    return new NotificationSendError(message, "transient", retryAfterMilliseconds(headers?.["retry-after"]));
  }
  return new NotificationSendError(message, "permanent");
}

export class EmailChannel implements NotificationChannel {
  readonly type = "EMAIL" as const;

  constructor(
    private readonly resend: Pick<Resend, "emails">,
    private readonly fromDomain: string,
  ) {}

  static fromEnvironment(): EmailChannel {
    const apiKey = process.env.RESEND_API_KEY;
    const fromDomain = process.env.EMAIL_FROM_DOMAIN;
    if (!apiKey || !fromDomain) {
      throw new NotificationSendError(
        "RESEND_API_KEY and EMAIL_FROM_DOMAIN must be configured for email delivery.",
        "permanent",
      );
    }
    return new EmailChannel(new Resend(apiKey), fromDomain);
  }

  async send(message: OutboundMessage): Promise<{ providerId: string }> {
    let result: Awaited<ReturnType<Resend["emails"]["send"]>>;
    try {
      result = await this.resend.emails.send(
        {
          from: `${message.fromName} <rezervace@${this.fromDomain}>`,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
          replyTo: message.replyTo,
          headers: message.headers,
        },
        { idempotencyKey: message.idempotencyKey },
      );
    } catch (error) {
      throw new NotificationSendError(
        error instanceof Error ? error.message : "Email transport failed.",
        "transient",
      );
    }

    if (result.error) throw classifyError(result.error);
    if (!result.data?.id) throw new NotificationSendError("Resend returned no email id.", "transient");
    return { providerId: result.data.id };
  }
}
