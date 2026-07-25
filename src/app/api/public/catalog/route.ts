import { loadPublicCatalog } from "@/server/public/catalog";
import { tenantNotFoundResponse } from "@/server/public/http";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export async function GET() {
  const result = await withPublicRequestTenant(() =>
    loadPublicCatalog(new Date()),
  );

  return result
    ? Response.json(result, {
        headers: { "Cache-Control": "private, max-age=30" },
      })
    : tenantNotFoundResponse();
}

