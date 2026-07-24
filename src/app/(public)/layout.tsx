import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { withRequestTenant } from "@/server/tenancy/request";

export default async function PublicLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const resolved = await withRequestTenant(() => ({ children }));

  if (!resolved) {
    notFound();
  }

  return resolved.children;
}
