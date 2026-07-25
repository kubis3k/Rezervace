import { Body, Button, Container, Heading, Html, Link, Text } from "@react-email/components";
import type { ReactNode } from "react";

export function EmailLayout({
  title,
  children,
  managementUrl,
  phone,
}: {
  title: string;
  children: ReactNode;
  managementUrl?: string;
  phone?: string | null;
}) {
  return (
    <Html lang="cs">
      <Body style={{ fontFamily: "Arial, sans-serif", color: "#18181b" }}>
        <Container style={{ maxWidth: "600px", margin: "0 auto", padding: "24px" }}>
          <Heading>{title}</Heading>
          {children}
          {managementUrl ? <Button href={managementUrl}>Přesunout / Zrušit</Button> : null}
          {phone ? <Text><Link href={`tel:${phone}`}>Zavolat do salonu: {phone}</Link></Text> : null}
        </Container>
      </Body>
    </Html>
  );
}
