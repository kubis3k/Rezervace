import { NextResponse, type NextRequest } from "next/server";

function stripPort(host: string): string {
  return host.replace(/:\d+$/, "").toLowerCase();
}

function getTenantHeaders(host: string): {
  slug?: string;
  customDomain?: string;
} {
  const rootDomain = (
    process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost"
  ).toLowerCase();
  const normalizedHost = stripPort(host);

  if (
    normalizedHost === rootDomain ||
    normalizedHost === `app.${rootDomain}` ||
    normalizedHost === `www.${rootDomain}`
  ) {
    return {};
  }

  if (normalizedHost.endsWith(`.${rootDomain}`)) {
    const slug = normalizedHost.slice(0, -(rootDomain.length + 1));

    if (slug && !slug.includes(".")) {
      return { slug };
    }
  }

  return { customDomain: normalizedHost };
}

export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  const host = request.headers.get("host");

  if (host) {
    const tenant = getTenantHeaders(host);

    if (tenant.slug) {
      requestHeaders.set("x-tenant-slug", tenant.slug);
      requestHeaders.delete("x-tenant-domain");
    } else if (tenant.customDomain) {
      requestHeaders.set("x-tenant-domain", tenant.customDomain);
      requestHeaders.delete("x-tenant-slug");
    } else {
      requestHeaders.delete("x-tenant-slug");
      requestHeaders.delete("x-tenant-domain");
    }
  }

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
