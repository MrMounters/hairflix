import { LOCATIONS, SERVICES } from "../catalog.mjs";
import { DEFAULTS, key, rows } from "./settings.mjs";

export const TEMPE_BARBERS = [
  "Michael A.", "Abby A.", "Henry C.", "David G.", "Alex A.", "Ash A.", "Jackson B.", "Kerbyn T.",
];
const locationId = "university";
export const TEMPE_MENU_SETUP = key("migrations", "university-booking-menu-v1");

export function matchesTempeBarber(actual, reference) {
  const [first, initial] = reference.toLowerCase().split(" ");
  const [given, family] = actual.trim().toLowerCase().split(/\s+/);
  return given === first && family?.[0] === initial[0];
}

export function seedTempeBooking(records, at) {
  if (records[TEMPE_MENU_SETUP]) return;
  const scope = "location/" + locationId;
  const published = LOCATIONS.find((shop) => shop.id === locationId);
  for (const [group, value] of [
    ["availability", { week: structuredClone(published.hours), closedDates: [] }],
    ["booking", { ...DEFAULTS.booking, enabled: true }],
  ]) {
    const settingId = scope + "/" + group;
    records[key("settings", settingId)] ||= { id: settingId, scope, group, revision: 1, updatedAt: at, value };
  }
  const barbers = rows(records, "users").filter((user) =>
    user.active && user.role === "barber" && user.locations.includes(locationId) &&
    TEMPE_BARBERS.some((name) => matchesTempeBarber(user.name, name)),
  );
  const existing = rows(records, "services");
  for (const barber of barbers) {
    for (const service of SERVICES) {
      if (existing.some((item) => item.barberId === barber.id && item.locationId === locationId &&
        item.name.toLowerCase() === service.name.toLowerCase())) continue;
      const id = `university-${barber.id}-${service.id}`;
      records[key("services", id)] ||= {
        id, barberId: barber.id, locationId, name: service.name, description: "",
        cents: service.priceCents, minutes: service.durationMins, active: true, revision: 1,
        category: "Services", icon: "cut",
      };
    }
  }
  records[TEMPE_MENU_SETUP] = { at };
}
