import type { BarberOption } from "./types";

export function StepBarber({
  barbers,
  onSelect,
}: {
  barbers: BarberOption[];
  onSelect: (barber: BarberOption) => void;
}) {
  const nearest = [...barbers]
    .filter((barber) => barber.nearestAvailableDate)
    .sort(
      (left, right) =>
        left.nearestAvailableDate!.localeCompare(right.nearestAvailableDate!),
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
                {barber.nearestAvailabilityLabel
                  ? barber.nearestAvailabilityLabel
                  : "Momentálně bez volných termínů"}
              </small>
            </span>
          </button>
        ))}
      </div>
      {barbers.some((barber) => !barber.nearestAvailableDate) ? (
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
