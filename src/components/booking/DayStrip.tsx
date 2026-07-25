import { formatCalendarDate } from "@/lib/format";

export function DayStrip({
  dates,
  selectedDate,
  fullDates,
  onSelect,
}: {
  dates: string[];
  selectedDate: string | null;
  fullDates: Set<string>;
  onSelect: (date: string) => void;
}) {
  return (
    <div className="day-strip" aria-label="Výběr dne">
      {dates.map((date) => (
        <button
          type="button"
          key={date}
          className={selectedDate === date ? "selected" : undefined}
          aria-pressed={selectedDate === date}
          onClick={() => onSelect(date)}
        >
          {formatCalendarDate(date)}
          {fullDates.has(date) ? <small>Plno</small> : null}
        </button>
      ))}
    </div>
  );
}
