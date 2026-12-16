import { DEFAULTS, key, rows } from "./settings.mjs";

export const SCOTTSDALE_MENU_SETUP = key("migrations", "scottsdale-booking-menu-v1");
const locationId = "scottsdale";
const hours = [540, 1080];
const menu = [
  ["skin-fade-beard", "Skin fade and hot towel beard", 45, 5900, "cut"],
  ["haircut-beard", "Regular haircut and hot towel beard trim", 45, 5400, "cut"],
  ["head-shave", "Head shave", 15, 3000, "razor"],
  ["skin-fade", "Skin fade", 25, 4000, "cut"],
  ["beard-trim", "Hot towel beard trim", 15, 2500, "beard"],
  ["haircut", "Regular haircut", 20, 3500, "cut"],
  ["line-up", "All over line up", 10, 1500, "cut"],
  ["perm-haircut", "Perm and haircut", 100, 14000, "cut"],
  ["ear-nose-wax", "Ear and nose wax", 5, 1200, "wax"],
  ["womens-haircut", "Women’s haircut and blowout", 45, 7500, "dryer"],
];
const firstName = (name) => name.trim().toLowerCase().split(/\s+/)[0];
const scottsdaleBarber = (barber) =>
  barber.active && barber.role === "barber" && barber.locations.includes(locationId);

export function scottsdaleBarberPhoto(barber, shop) {
  if (shop !== locationId || !scottsdaleBarber(barber)) return undefined;
  const name = firstName(barber.name);
  if (name === "lara") return "/assets/lara-scottsdale.png";
  if (name === "dan" || name === "daniel") return "/assets/dan-scottsdale.webp";
}

export function seedScottsdaleBooking(records, at) {
  if (records[SCOTTSDALE_MENU_SETUP]) return;
  const barbers = rows(records, "users").filter(scottsdaleBarber);
  const dan = barbers.find((person) => ["dan", "daniel"].includes(firstName(person.name)));
  const lara = barbers.find((person) => firstName(person.name) === "lara");
  if (!dan || !lara) return;

  const scope = "location/scottsdale";
  for (const [group, value] of [
    ["availability", { week: Array.from({ length: 7 }, () => [...hours]), closedDates: [] }],
    ["booking", { ...DEFAULTS.booking, enabled: true }],
  ]) {
    const settingId = scope + "/" + group;
    records[key("settings", settingId)] ||= {
      id: settingId, scope, group, revision: 1, updatedAt: at, value,
    };
  }

  const existing = rows(records, "services");
  for (const barber of [dan, lara]) {
    for (const [slug, name, minutes, cents, icon] of menu) {
      if (existing.some((service) => service.barberId === barber.id &&
        service.locationId === locationId && service.name.toLowerCase() === name.toLowerCase()))
        continue;
      const id = `scottsdale-${barber.id}-${slug}`;
      records[key("services", id)] ||= {
        id, barberId: barber.id, locationId, name, description: "", icon,
        category: icon === "beard" || icon === "wax" ? "Grooming" : "Haircuts",
        cents, minutes, active: true, revision: 1,
      };
    }
  }

  records[SCOTTSDALE_MENU_SETUP] = { at };
}
