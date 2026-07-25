import { NextResponse } from "next/server";

import { dispatchDueNotifications } from "@/lib/notifications/dispatcher";
import { isAuthorizedCronRequest } from "@/server/cron/authorize";

async function dispatch(request: Request): Promise<NextResponse> {
  if (!isAuthorizedCronRequest(request)) return new NextResponse("Unauthorized", { status: 401 });
  const result = await dispatchDueNotifications();
  // This job does not write models that affect availability, so cache invalidation is not required.
  return NextResponse.json(result);
}

export const GET = dispatch;
export const POST = dispatch;
