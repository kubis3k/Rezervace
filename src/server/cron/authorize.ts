import { env } from "@/env";

/** Reject unauthenticated Vercel Cron requests without disclosing configuration. */
export function isAuthorizedCronRequest(request: Request): boolean {
  if (!env.CRON_SECRET) {
    return false;
  }

  return request.headers.get("authorization") === `Bearer ${env.CRON_SECRET}`;
}
