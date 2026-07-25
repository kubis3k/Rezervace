import { z } from "zod";

import { addBookingEmail } from "@/server/public/bookingDetail";
import {
  invalidRequest,
  tenantNotFoundResponse,
} from "@/server/public/http";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

const schema = z.object({ email: z.email() });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalidRequest({ email: "Zadejte platný e-mail." });

  const { token } = await params;
  const updated = await withPublicRequestTenant(() =>
    addBookingEmail(token, parsed.data.email),
  );

  return updated
    ? Response.json({ ok: true })
    : tenantNotFoundResponse();
}

