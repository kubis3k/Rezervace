"use client";

import { useRef } from "react";

import { formatTime } from "@/lib/format";
import type { ApiSlot } from "./types";

const sections = [
  { label: "Dopoledne", from: 0, to: 12 },
  { label: "Odpoledne", from: 12, to: 17 },
  { label: "Večer", from: 17, to: 24 },
];

export function TimeGrid({
  slots,
  timezone,
  selectedTime,
  onSelect,
}: {
  slots: ApiSlot[];
  timezone: string;
  selectedTime: string | null;
  onSelect: (slot: ApiSlot) => void;
}) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const moveFocus = (index: number, delta: number) => {
    const next = (index + delta + slots.length) % slots.length;
    buttons.current[next]?.focus();
  };

  if (slots.length === 0) {
    return (
      <div className="empty-day">
        <p>Tenhle den už je plný.</p>
        <button type="button" disabled title="Připravujeme">
          Chci vědět, až se uvolní
        </button>
      </div>
    );
  }

  return (
    <div role="radiogroup" aria-label="Dostupné časy">
      {sections.map((section) => {
        const sectionSlots = slots.filter((slot) => {
          const hour = Number(formatTime(slot.startsAt, timezone).slice(0, 2));
          return hour >= section.from && hour < section.to;
        });
        if (sectionSlots.length === 0) return null;

        return (
          <section className="time-section" key={section.label}>
            <h3>{section.label}</h3>
            <div className="time-grid">
              {sectionSlots.map((slot) => {
                const index = slots.indexOf(slot);
                const time = formatTime(slot.startsAt, timezone);
                const selected = selectedTime === time;
                return (
                  <button
                    key={`${slot.barberId}-${slot.startsAt}`}
                    ref={(element) => {
                      buttons.current[index] = element;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected || (!selectedTime && index === 0) ? 0 : -1}
                    className={selected ? "selected" : undefined}
                    onClick={() => onSelect(slot)}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                        event.preventDefault();
                        moveFocus(index, 1);
                      }
                      if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                        event.preventDefault();
                        moveFocus(index, -1);
                      }
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(slot);
                      }
                    }}
                  >
                    {time}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

