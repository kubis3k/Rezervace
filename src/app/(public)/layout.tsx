/* eslint-disable @next/next/no-html-link-for-pages -- plain anchors keep the public shell out of the client bundle */
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { withPublicRequestTenant } from "@/server/public/requestTenant";

export default async function PublicLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const tenant = await withPublicRequestTenant((value) => value);

  if (!tenant) {
    notFound();
  }

  return (
    <div className="theme-public public-frame">
      <header className="public-header">
        <a href="/" className="brand">
          {tenant.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={tenant.logoUrl} alt="" />
          ) : null}
          <span>{tenant.name}</span>
        </a>
        {tenant.phone ? (
          <a href={`tel:${tenant.phone}`} rel="noreferrer noopener">
            {tenant.phone}
          </a>
        ) : null}
      </header>
      {children}
      <footer className="public-footer">
        <span>{tenant.name}</span>
        <nav>
          <a href="/gdpr">Ochrana údajů</a>
          <a href="/podminky">Podmínky</a>
        </nav>
      </footer>
    </div>
  );
}
