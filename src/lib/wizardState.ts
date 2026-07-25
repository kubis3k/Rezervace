export type WizardStep = 1 | 2 | 3 | 4;

export type WizardSelection = {
  barber: string | null;
  service: string | null;
  date: string | null;
  time: string | null;
};

type SearchParamsReader = Pick<URLSearchParams, "get">;

export function readWizardSelection(
  searchParams: SearchParamsReader,
): WizardSelection {
  return {
    barber: searchParams.get("barber"),
    service: searchParams.get("service"),
    date: searchParams.get("date"),
    time: searchParams.get("time"),
  };
}

export function deriveWizardStep(
  selection: WizardSelection,
): WizardStep {
  if (!selection.barber) return 1;
  if (!selection.service) return 2;
  if (!selection.date || !selection.time) return 3;
  return 4;
}

export function updateWizardUrl(
  pathname: string,
  current: SearchParamsReader & { toString(): string },
  updates: Partial<Record<keyof WizardSelection, string | null>>,
): string {
  const next = new URLSearchParams(current.toString());

  for (const [key, value] of Object.entries(updates)) {
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
  }

  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}

