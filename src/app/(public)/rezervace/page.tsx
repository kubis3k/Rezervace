import { Suspense } from "react";
import { notFound } from "next/navigation";

import { BookingWizard } from "@/components/booking/BookingWizard";
import { loadPublicCatalog } from "@/server/public/catalog";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export default async function BookingPage() {
  const catalog = await withPublicRequestTenant(() =>
    loadPublicCatalog(new Date()),
  );
  if (!catalog) notFound();

  return (
    <Suspense fallback={<div className="wizard-loading">Načítám rezervaci…</div>}>
      <BookingWizard catalog={catalog} />
    </Suspense>
  );
}

