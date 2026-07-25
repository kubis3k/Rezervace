import { formatPrice } from "@/lib/format";

export function StickyRecapBar({
  barber,
  service,
  price,
  currency,
  onAction,
}: {
  barber?: string;
  service?: string;
  price?: number;
  currency: string;
  onAction?: () => void;
}) {
  if (!barber && !service) return null;

  return (
    <aside className="sticky-recap" aria-label="Rekapitulace rezervace">
      <p>
        <strong>{barber}</strong>
        {service ? ` · ${service}` : ""}
        {price !== undefined ? ` · ${formatPrice(price, currency)}` : ""}
      </p>
      {onAction ? (
        <button type="button" onClick={onAction}>
          Dokončit rezervaci
        </button>
      ) : null}
    </aside>
  );
}

