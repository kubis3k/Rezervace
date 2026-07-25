import {
  formatDate,
  formatTime,
} from "@/lib/format";
import type { ApiSlot, BarberOption } from "./types";

export function AlternativesPrompt({
  alternatives,
  barbers,
  timezone,
  onSelect,
}: {
  alternatives: ApiSlot[];
  barbers: BarberOption[];
  timezone: string;
  onSelect: (slot: ApiSlot) => void;
}) {
  return (
    <section className="alternatives" aria-live="polite">
      <h3>Někdo byl rychlejší.</h3>
      <p>Tyhle termíny jsou volné teď:</p>
      <div>
        {alternatives.map((slot) => {
          const barber = barbers.find(({ id }) => id === slot.barberId);
          return (
            <button
              type="button"
              key={`${slot.barberId}-${slot.startsAt}`}
              data-other-barber={slot.isDifferentBarber || undefined}
              onClick={() => onSelect(slot)}
            >
              <strong>{formatTime(slot.startsAt, timezone)}</strong>
              <span>{formatDate(slot.startsAt, timezone)}</span>
              {slot.isDifferentBarber ? (
                <small>s {barber?.displayName ?? "jiným barberem"}</small>
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

