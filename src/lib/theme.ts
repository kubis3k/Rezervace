export const DEFAULT_ACCENT = "#c8963e";
export const PUBLIC_BASE = "#0b0b0c";

function rgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match?.[1]) return null;
  return [
    Number.parseInt(match[1].slice(0, 2), 16),
    Number.parseInt(match[1].slice(2, 4), 16),
    Number.parseInt(match[1].slice(4, 6), 16),
  ];
}

function luminance(hex: string): number | null {
  const channels = rgb(hex);
  if (!channels) return null;
  const [red, green, blue] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

export function contrastRatio(foreground: string, background: string): number {
  const light = luminance(foreground);
  const dark = luminance(background);
  if (light === null || dark === null) return 0;
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
}

export function safeAccentColor(
  requested: string | null | undefined,
  warn: (message: string) => void = console.warn,
): string {
  if (!requested) return DEFAULT_ACCENT;
  if (contrastRatio(requested, PUBLIC_BASE) >= 4.5) return requested;

  warn(
    `Tenant accent ${requested} does not meet WCAG AA against ${PUBLIC_BASE}; using ${DEFAULT_ACCENT}.`,
  );
  return DEFAULT_ACCENT;
}

