import { DayStrip } from "./DayStrip";
import { TimeGrid } from "./TimeGrid";
import type { ApiSlot } from "./types";

export function StepTime({
  days,
  selectedDate,
  selectedTime,
  timezone,
  loading,
  onDate,
  onTime,
}: {
  days: Record<string, ApiSlot[]>;
  selectedDate: string | null;
  selectedTime: string | null;
  timezone: string;
  loading: boolean;
  onDate: (date: string) => void;
  onTime: (slot: ApiSlot) => void;
}) {
  const dates = Object.keys(days);

  if (loading) {
    return (
      <div className="time-skeleton" aria-label="Načítám dostupné termíny">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
    );
  }

  return (
    <div>
      <DayStrip
        dates={dates}
        selectedDate={selectedDate}
        fullDates={new Set(dates.filter((date) => days[date]?.length === 0))}
        onSelect={onDate}
      />
      <TimeGrid
        slots={selectedDate ? (days[selectedDate] ?? []) : []}
        timezone={timezone}
        selectedTime={selectedTime}
        onSelect={onTime}
      />
    </div>
  );
}
