import { formatPrice } from "@/lib/format";
import type { ServiceOption } from "./types";

export function StepService({
  services,
  currency,
  onSelect,
}: {
  services: ServiceOption[];
  currency: string;
  onSelect: (service: ServiceOption) => void;
}) {
  return (
    <div className="choice-grid">
      {services.map((service) => (
        <button
          className="service-card"
          key={service.id}
          type="button"
          onClick={() => onSelect(service)}
        >
          <span>
            <strong>{service.name}</strong>
            <small>{service.durationMinutes} min</small>
          </span>
          <b>{formatPrice(service.priceCzk, currency)}</b>
          {service.description ? (
            <details onClick={(event) => event.stopPropagation()}>
              <summary>Více o službě</summary>
              <p>{service.description}</p>
            </details>
          ) : null}
        </button>
      ))}
    </div>
  );
}

