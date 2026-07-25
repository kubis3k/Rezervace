import { formatDate, formatTime } from "@/lib/format";
import type { BarberOption } from "./types";

export function StepBarber({
  barbers,
  timezone,
  onSelect,
}: {
  barbers: BarberOption[];
  timezone: string;
  onSelect: (barber: BarberOption) => void;
}) {
  const nearest = [...barbers]
    .filter((barber) => barber.nearestSlot)
    .sort(
      (left, right) =>
        new Date(left.nearestSlot!).getTime() -
        new Date(right.nearestSlot!).getTime(),
    )[0];

  return (
    <div className="step-stack">
      {nearest ? (
        <button
          className="choice-card choice-card-featured"
          type="button"
          onClick={() => onSelect(nearest)}
        >
          <span className="choice-avatar">✦</span>
          <span>
            <strong>Je mi to jedno</strong>
            <small>Nejdřív volný termín</small>
          </span>
        </button>
      ) : null}
      <div className="choice-grid">
        {barbers.map((barber) => (
          <button
            className="choice-card"
            key={barber.id}
            type="button"
            onClick={() => onSelect(barber)}
          >
            <span
              className="choice-avatar"
              aria-hidden="true"
              style={
                barber.photoUrl
                  ? { backgroundImage: `url(${barber.photoUrl})` }
                  : undefined
              }
            >
              {!barber.photoUrl
                ? barber.displayName.slice(0, 1).toUpperCase()
                : null}
            </span>
            <span>
              <strong>{barber.displayName}</strong>
              <small>
                {barber.nearestSlot
                  ? `Nejbližší volno: ${formatDate(barber.nearestSlot, timezone)}, ${formatTime(barber.nearestSlot, timezone)}`
                  : "Momentálně bez volných termínů"}
              </small>
            </span>
          </button>
        ))}
      </div>
      {barbers.some((barber) => !barber.nearestSlot) ? (
        <button
          className="text-action"
          type="button"
          disabled
          title="Připravujeme"
        >
          Chci vědět, až se uvolní termín · Připravujeme
        </button>
      ) : null}
    </div>
  );
}

