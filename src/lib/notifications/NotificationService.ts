import { renderTemplate } from "@/lib/notifications/templates";
import type { NotificationChannel, NotificationTemplate, TemplateContext } from "@/lib/notifications/types";

export class NotificationService {
  constructor(private readonly channels: readonly NotificationChannel[]) {}

  async dispatch({
    channel,
    template,
    context,
    recipient,
    idempotencyKey,
  }: {
    channel: "EMAIL" | "SMS";
    template: NotificationTemplate;
    context: TemplateContext;
    recipient: string;
    idempotencyKey: string;
  }): Promise<{ providerId: string }> {
    const selected = this.channels.find((item) => item.type === channel);
    if (!selected) throw new Error(`No notification channel registered for ${channel}.`);
    const rendered = await renderTemplate(template, context);
    return selected.send({
      to: recipient,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      replyTo: context.tenant.email ?? undefined,
      fromName: context.tenant.name,
      idempotencyKey,
    });
  }
}
