import type { Metadata } from "next";
import { headers } from "next/headers";
import { Bebas_Neue, Inter } from "next/font/google";
import "@/env";
import "./globals.css";
import { safeAccentColor } from "@/lib/theme";
import { resolveActiveTenant } from "@/server/tenancy/resolve";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "latin-ext"],
});

const bebasNeue = Bebas_Neue({
  variable: "--font-bebas-neue",
  subsets: ["latin", "latin-ext"],
  weight: "400",
});

export const metadata: Metadata = {
  title: "Rezervační systém",
  description: "Rezervační systém pro barbershopy",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  const slug = requestHeaders.get("x-tenant-slug");
  const customDomain = requestHeaders.get("x-tenant-domain");
  const tenant = slug
    ? await resolveActiveTenant({ kind: "slug", value: slug })
    : customDomain
      ? await resolveActiveTenant({
          kind: "customDomain",
          value: customDomain,
        })
      : null;
  const accent = safeAccentColor(tenant?.accentColor);

  return (
    <html
      lang="cs"
      style={{ "--color-tenant-accent": accent } as React.CSSProperties}
    >
      <body className={`${inter.variable} ${bebasNeue.variable} antialiased`}>
        {children}
      </body>
    </html>
  );
}
