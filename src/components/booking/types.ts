export type TenantBrand = {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  logoUrl: string | null;
  accentColor: string | null;
  heroImageUrl: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  mapsUrl: string | null;
  cancellationPolicyText: string | null;
  cancelDeadlineHours: number;
  rescheduleDeadlineHours: number;
  allowClientCancel: boolean;
  allowClientReschedule: boolean;
};

export type BarberOption = {
  id: string;
  slug: string;
  displayName: string;
  bio: string | null;
  photoUrl: string | null;
  nearestAvailableDate: string | null;
  nearestAvailabilityLabel: string | null;
};

export type ServiceOption = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCzk: number;
  barberId: string;
};

export type PublicCatalog = {
  tenant: TenantBrand;
  barbers: BarberOption[];
  services: ServiceOption[];
};

export type ApiSlot = {
  barberId: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  priceCzk: number;
  isDifferentBarber?: boolean;
};
