import { notFound } from "next/navigation";

import { loadPublicCatalog } from "@/server/public/catalog";
import { withPublicRequestTenant } from "@/server/public/requestTenant";

export default async function Home() {
  const catalog = await withPublicRequestTenant(() =>
    loadPublicCatalog(new Date()),
  );
  if (!catalog) notFound();

  return (
    <main className="landing">
      <section
        className="hero"
        style={
          catalog.tenant.heroImageUrl
            ? {
                backgroundImage: `linear-gradient(90deg, rgba(11,11,12,.96), rgba(11,11,12,.45)), url(${catalog.tenant.heroImageUrl})`,
              }
            : undefined
        }
      >
        <p className="eyebrow">Řemeslo. Klid. Přesný čas.</p>
        <h1>Ostrý střih bez čekání.</h1>
        <p>
          Vyberte si svého barbera a termín, který vám sedne. Hotovo do půl
          minuty.
        </p>
        <a className="primary-cta" href="/rezervace">
          Rezervovat termín
        </a>
      </section>
      <section className="landing-proof">
        <span>Online rezervace 24/7</span>
        <span>Cenu znáte předem</span>
        <span>Správa termínu bez účtu</span>
      </section>
    </main>
  );
}
