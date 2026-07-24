# Availability engine
1. `compute.ts` is a pure interval engine with no database or tenant knowledge.
2. It receives UTC work and busy intervals and returns service-length UTC slots.
3. Busy intervals are sorted, merged, and subtracted from working windows.
4. Slot starts align to a required virtual local-midnight `gridOrigin`, anchored
   to the UTC offset active when working hours begin.
5. Buffers block capacity but are not included in a returned slot’s end time.
6. `resolve.ts` owns all database access and tenant timezone conversion.
7. Working hours use exclusive barber-exception-to-salon-default priority.
8. Resolver data is loaded in bulk and cached for 30 seconds without `now`.
9. Appointment, schedule, service, or barber mutations must invalidate its tags.
10. New busy sources can be appended without changing `computeSlots`.
