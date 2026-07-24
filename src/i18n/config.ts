export const defaultLocale = "cs" as const;

export const supportedLocales = [defaultLocale] as const;

export type Locale = (typeof supportedLocales)[number];
