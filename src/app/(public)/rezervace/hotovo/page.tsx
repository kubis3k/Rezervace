import { redirect } from "next/navigation";

export default function LegacyConfirmationPage() {
  // Intentionally ignore any legacy query parameters so a token is never
  // propagated from this retired route into a new URL.
  redirect("/rezervace");
}
