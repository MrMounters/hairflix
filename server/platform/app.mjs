import { TEMPE_BARBERS, TEMPE_MENU_SETUP, matchesTempeBarber, seedTempeBooking } from "./tempe-menu.mjs";
import { appointmentCalendar } from "./appointment-calendar.mjs";
import { createSmsVerification, smsCustomerKey, smsPhone } from "./sms-verification.mjs";
import { SCOTTSDALE_MENU_SETUP, scottsdaleBarberPhoto, seedScottsdaleBooking } from "./scottsdale-menu.mjs";
import { deliverNotifications } from "./delivery.mjs";
import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { passwordHash, verifyPassword } from "../connect.mjs";
import { platformRepository, redisCredentials } from "./repository.mjs";
import {
  DEFAULTS,
  LOCATIONS,
  PlatformError,
  check,
  key,
  entries,
  peek,
  rows,
  resolveSettings,
  validateSettings,
  permission,
  dayNow,
  dateTime,
  validDate,
  overlap,
} from "./settings.mjs";
const sha = (s) => createHash("sha256").update(String(s)).digest("hex");
const CUSTOMER_COOKIE = "hairflix_customer";
const CUSTOMER_SESSION_SECONDS = 30 * 24 * 60 * 60;
const equal = (a, b) =>
  timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const sanitizeUser = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  phone: u.phone || "",
  role: u.role,
  ...(u.platformAdmin ? { platformAdmin: true } : {}),
  locations: u.locations,
  active: u.active,
  ...(u.rosterOnly ? { rosterOnly: true } : {}),
  availabilityLocked: !!u.availabilityLocked,
});
const allowed = (u, v) =>
  u.role === "owner" ||
  (u.role === "barber" && v.barberId === u.id) ||
  (u.role === "customer" && v.customerId === u.id);
const safeText = (s, max = 1000) => {
  check(
    typeof s === "string" && s.trim().length && s.length <= max,
    "Enter valid text.",
  );
  return s.trim();
};
const id = () => randomUUID();
function appointmentPrice(services, taxBps) {
  const subtotalCents = services.reduce((total, service) => total + service.cents, 0);
  const taxCents = Math.round((subtotalCents * taxBps) / 10000);
  return { subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}
const appointmentMinutes = (services) =>
  services.reduce((total, service) => total + service.minutes, 0);
export function ensureScottsdaleRoster(records, at) {
  const marker = key("migrations", "scottsdale-roster-v1");
  if (records[marker]) return;
  for (const [name, aliases] of [
    ["Dan", ["dan", "daniel"]],
    ["Lara", ["lara"]],
  ]) {
    const existing = rows(records, "users").some(
      (u) => u.role === "barber" && u.locations.includes("scottsdale") &&
        aliases.includes(u.name.trim().split(/\s+/)[0].toLowerCase()),
    );
    if (existing) continue;
    const barber = {
      id: id(), name, role: "barber", locations: ["scottsdale"],
      active: true, rosterOnly: true, at,
    };
    records[key("users", barber.id)] = barber;
  }
  records[marker] = { at };
}
const TEMPE_ROSTER_SETUP = key("migrations", "tempe-roster-v1");
function ensureTempeRoster(records, at) {
  if (records[TEMPE_ROSTER_SETUP]) return;
  const tempe = rows(records, "users").filter((user) =>
    user.role === "barber" && user.locations.includes("university"));
  for (const name of TEMPE_BARBERS) {
    if (tempe.some((user) => matchesTempeBarber(user.name, name))) continue;
    const barber = {
      id: id(), name, role: "barber", locations: ["university"], active: true, rosterOnly: true, at,
    };
    records[key("users", barber.id)] = barber;
  }
  records[TEMPE_ROSTER_SETUP] = { at };
}
export function createPlatformApp(env = {}, deps = {}) {
  const clock = deps.clock || Date.now,
    fetcher = deps.fetcher || fetch;
  let repository = deps.repository ? Promise.resolve(deps.repository) : null;
  async function repo() {
    repository = repository || platformRepository(env);
    return repository;
  }
  const ready = () =>
    !!(
      deps.repository ||
      env.APP_DATABASE_FILE ||
      redisCredentials(env)
    );
  const response = (status, value, extra = {}) => ({
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
    body: JSON.stringify(value),
  });
  async function transaction(fn) {
    const r = await repo();
    check(r, "Configure durable app storage.", 503);
    for (let n = 0; n < 8; n++) {
      const snapshot = await r.read(),
        draft = snapshot.draft(),
        result = await fn(draft.view),
        changes = draft.changes();
      if (
        !Object.keys(changes).length ||
        (await r.commit(snapshot.revision, changes))
      )
        return result;
    }
    throw new PlatformError(
      409,
      "Another person changed these records. Refresh and try again.",
    );
  }
  const sms = createSmsVerification({ env, transaction, fetcher, clock });
  function verifiedCustomer(records, phone, contact = {}) {
    const phoneKey = smsCustomerKey(phone);
    const userId = records[phoneKey]?.userId || id();
    const user = records[key("users", userId)] ||= {
      id: userId, name: contact.name || "Hairflix customer", role: "customer",
      phone, locations: [], active: true, at: clock(),
    };
    check(user.active && user.role === "customer", "This customer account is inactive.", 403);
    const customer = records[key("customers", userId)] ||= {
      id: userId, userId, name: user.name, phone, email: "", notes: "", marketingConsent: false, at: clock(),
    };
    if (contact.name && user.name === "Hairflix customer") user.name = contact.name;
    if (contact.name && customer.name === "Hairflix customer") customer.name = contact.name;
    if (contact.email && !customer.email) customer.email = contact.email;
    records[phoneKey] ||= { userId };
    return user;
  }
  function loginSession(records, user, token = randomBytes(32).toString("base64url")) {
    const session = { id: sha(token), userId: user.id, expiresAt: clock() + 7 * 86400000 };
    records[key("sessions", session.id)] = session;
    return { token, user: sanitizeUser(user), expiresAt: session.expiresAt };
  }
  function customerCookie(token, maxAge = CUSTOMER_SESSION_SECONDS) {
    const secure = env.VERCEL === "1" || env.PUBLIC_ORIGIN?.startsWith("https:");
    return `${CUSTOMER_COOKIE}=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  }
  function customerCookieToken(req) {
    const value = String(req.headers?.cookie || "").split(";")
      .map((part) => part.trim()).find((part) => part.startsWith(CUSTOMER_COOKIE + "="))
      ?.slice(CUSTOMER_COOKIE.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(value || "") ? value : undefined;
  }
  function rememberedCustomer(records, token) {
    if (!token) return undefined;
    const session = records[key("sessions", sha(token))];
    if (!session?.verifiedPhone || session.expiresAt <= clock()) return undefined;
    const user = records[key("users", session.userId)];
    if (user?.active && user.role === "customer" &&
      records[smsCustomerKey(session.verifiedPhone)]?.userId === user.id) return { session, user };
  }
  function rememberCustomer(records, user, verifiedPhone, previousToken) {
    for (const session of rows(records, "sessions")) {
      if (session.verifiedPhone && session.expiresAt <= clock()) delete records[key("sessions", session.id)];
    }
    if (previousToken && rememberedCustomer(records, previousToken)) {
      delete records[key("sessions", sha(previousToken))];
    }
    const token = randomBytes(32).toString("base64url");
    const session = { id: sha(token), userId: user.id, verifiedPhone, expiresAt: clock() + CUSTOMER_SESSION_SECONDS * 1000 };
    records[key("sessions", session.id)] = session;
    return { cookie: customerCookie(token), data: { user: sanitizeUser(user), expiresAt: session.expiresAt } };
  }
  function hairflixAccess(user) {
    return user?.role === "platform-admin"
      ? { ...user, role: "owner", platformAdmin: true } : user;
  }
  function capabilities() {
    return {
      storage: ready(),
      smsVerification: sms.enabled,
      adminSms: sms.enabled && !!sms.adminPhone,
      ownerSms: sms.enabled && !!sms.ownerPhone,
      push: true,
      email: !!(env.APP_EMAIL_API_KEY && env.APP_EMAIL_FROM),
      sms: !!(
        env.APP_SMS_ACCOUNT_ID &&
        env.APP_SMS_AUTH_TOKEN &&
        env.APP_SMS_FROM
      ),
      payments: false,
      liveBooking: env.APP_LIVE_BOOKING === "true",
      wallet: false,
      tapToPay: false,
      instagram: false,
      whatsapp: false,
    };
  }
  function preferences(r, uid) {
    return {
      ...DEFAULTS.notifications,
      ...r[key("settings", "user/" + uid + "/notifications")]?.value,
    };
  }
  function notify(
    records,
    userIds,
    type,
    title,
    body,
    link = {},
    marketing = false,
    channels = ["push", "email", "sms"],
  ) {
    for (const userId of new Set(userIds.filter(Boolean))) {
      const user = records[key("users", userId)];
      if (!user?.active || user.rosterOnly) continue;
      const prefs = preferences(records, userId);
      if (marketing && !prefs.marketing) continue;
      const notification = {
        id: id(),
        userId,
        type,
        title,
        body,
        link,
        at: clock(),
        readAt: null,
        marketing,
      };
      records[key("notifications", notification.id)] = notification;
      for (const channel of channels) {
        if (
          marketing &&
          records[key("customers", userId)]?.contactOptOut?.[channel]
        )
          continue;
        if (
          !prefs[channel] ||
          (type === "message" && !prefs.newMessage) ||
          (type === "booking" && !prefs.booking) ||
          (type === "payment" && !prefs.payments)
        )
          continue;
        const event = {
          id: id(),
          notificationId: notification.id,
          userId,
          channel,
          status: "queued",
          attempts: 0,
          nextAttempt: clock(),
          at: clock(),
        };
        records[key("outbox", event.id)] = event;
      }
    }
  }
  function owners(r) {
    return rows(r, "users")
      .filter((u) => u.role === "owner" && u.active)
      .map((u) => u.id);
  }
  function audit(r, u, type, recordId, oldValue, newValue) {
    if (type.startsWith("visit.")) {
      oldValue = oldValue
        ? { ...oldValue, customerNotes: undefined }
        : oldValue;
      newValue = newValue
        ? { ...newValue, customerNotes: undefined }
        : newValue;
    }
    if (oldValue && newValue && typeof oldValue === "object" && typeof newValue === "object") {
      // Keep what changed, not two full copies of the record.
      const changed = [...new Set([...Object.keys(oldValue), ...Object.keys(newValue)])]
        .filter((field) => JSON.stringify(oldValue[field]) !== JSON.stringify(newValue[field]));
      [oldValue, newValue] = [oldValue, newValue].map((value) =>
        Object.fromEntries(changed.map((field) => [field, value[field]])));
    }
    const a = {
      id: id(),
      actorId: u.id,
      type,
      recordId,
      at: clock(),
      oldValue,
      newValue,
    };
    r[key("audit", a.id)] = a;
  }
  function requireOwner(u) {
    check(u.role === "owner", "Owner access required.", 403);
  }
  function requireStaff(u) {
    check(
      u.role === "owner" || u.role === "barber",
      "Staff access required.",
      403,
    );
  }
  function checkAppointment(r, u, v) {
    check(v, "Appointment not found.", 404);
    check(allowed(u, v), "You cannot access this appointment.", 403);
  }
  function checkLocation(u, locationId) {
    check(
      LOCATIONS.some((l) => l.id === locationId),
      "Choose a current location.",
    );
    check(
      u.role !== "barber" || u.locations.includes(locationId),
      "You are not assigned to this location.",
      403,
    );
  }
  // Everything a barber's day depends on, so checking many start times reads it once.
  function slotDay(r, barberId, locationId, date) {
    const sameDay = (x) => x.barberId === barberId && x.date === date;
    return {
      policy: resolveSettings(r, "booking", locationId, barberId),
      hours: [
        resolveSettings(r, "availability", locationId),
        resolveSettings(r, "availability", locationId, barberId),
      ],
      blocks: peek(r, "blocks").filter(sameDay),
      visits: peek(r, "visits")
        .filter((x) => sameDay(x) && !["cancelled", "no_show"].includes(x.status)),
    };
  }
  function checkSlot(
    r,
    barberId,
    locationId,
    date,
    start,
    length,
    ignoreId,
    walkIn = false,
    day = slotDay(r, barberId, locationId, date),
  ) {
    const b = r[key("users", barberId)];
    check(
      b?.active && b.role === "barber" && b.locations.includes(locationId),
      "Choose an assigned barber.",
    );
    check(
      validDate(date) &&
        Number.isInteger(start) &&
        Number.isInteger(length) &&
        length > 0 &&
        start >= 0 &&
        start + length <= 1440,
      "Choose a valid date and time.",
    );
    const policy = day.policy,
      at = dateTime(date, start),
      now = clock();
    if (walkIn === "existing") {
    } else if (walkIn)
      check(Math.abs(at - now) < 120000, "A walk-in must start now.");
    else {
      check(
        start % policy.slotMinutes === 0 &&
          at >= now + policy.leadMinutes * 60000,
        "Choose a future available time.",
      );
      check(
        at <= now + policy.windowDays * 86400000,
        "Outside the booking window.",
      );
    }
    const weekday = new Date(date + "T12:00Z").getUTCDay();
    for (const h of day.hours) {
      check(
        !h.closedDates.includes(date),
        "The shop or barber is closed that day.",
      );
      const range = h.week[weekday];
      check(
        range &&
          start >= range[0] &&
          start + length + policy.bufferMinutes <= range[1],
        "The full appointment must fit within working hours.",
      );
    }
    check(
      !day.blocks.some(
        (x) =>
          overlap(start, start + length + policy.bufferMinutes, x.start, x.end),
      ),
      "This time is blocked.",
      409,
    );
    check(
      !day.visits.some(
        (x) =>
          x.id !== ignoreId &&
          overlap(
            start,
            start + length + policy.bufferMinutes,
            x.start,
            x.start + x.duration + (x.policy?.bufferMinutes || 0),
          ),
      ),
      "This barber is already booked, possibly at another location.",
      409,
    );
  }
  function bookVisit(r, u, p) {
    const barberId = u.role === "barber" ? u.id : p.barberId;
    checkLocation(u, p.locationId);
    if (u.role === "customer") {
      check(u.guestBooking || !r[key("users", barberId)]?.rosterOnly, "Choose an available barber.");
      check(
        resolveSettings(r, "booking", p.locationId, barberId).enabled,
        "Online booking is closed for this barber.",
      );
    }
    check(
      env.APP_LIVE_BOOKING === "true" || env.APP_MODE === "pilot",
      "The Hairflix booking calendar is closed.",
      503,
    );
    let customerId = u.role === "customer" ? u.id : p.customerId,
      customer = r[key("customers", customerId)];
    if (!customer && u.role !== "customer" && p.walkIn) {
      customerId = id();
      customer = {
        id: customerId,
        name: p.client?.trim() || "Walk-in",
        phone: "",
        email: "",
        notes: "",
        marketingConsent: false,
        at: clock(),
      };
      r[key("customers", customerId)] = customer;
    }
    check(customer, "Choose a customer.");
    check(
      Array.isArray(p.serviceIds) &&
        p.serviceIds.length > 0 &&
        p.serviceIds.length <= 10,
      "Choose services.",
    );
    check(
      new Set(p.serviceIds).size === p.serviceIds.length,
      "A service was selected twice.",
    );
    const services = p.serviceIds.map((sid) => r[key("services", sid)]);
    check(
      services.every(
        (s) =>
          s?.active &&
          s.barberId === barberId &&
          s.locationId === p.locationId,
      ),
      "Choose services from this barber and location.",
    );
    const date = p.walkIn ? dayNow(clock()) : p.date,
      start = p.walkIn
        ? Number(
            new Intl.DateTimeFormat("en-US", {
              timeZone: "America/Phoenix",
              hourCycle: "h23",
              hour: "2-digit",
              minute: "2-digit",
            })
              .format(new Date(clock()))
              .split(":")
              .reduce((n, x, i) => n + Number(x) * (i ? 1 : 60), 0),
          )
        : p.start,
      length = appointmentMinutes(services);
    const count = p.repeatCount ?? 1;
    check(Number.isInteger(count) && count >= 1 && count <= 12 &&
      (count === 1 || (u.role !== "customer" && !p.walkIn)),
      "Choose up to 12 weekly appointments.");
    check(validDate(date), "Choose a valid date.");
    const dates = Array.from({length: count}, (_, i) =>
      new Date(Date.parse(date + "T12:00Z") + i * 7 * 86400000).toISOString().slice(0, 10),
    );
    for (const day of dates) {
      try {
        checkSlot(r, barberId, p.locationId, day, start, length, null, !!p.walkIn);
      } catch (error) {
        if (count > 1 && error instanceof PlatformError)
          throw new PlatformError(error.status, `${day}: ${error.message}`);
        throw error;
      }
    }
    const appointmentNotes = u.role !== "customer"
      ? String(p.appointmentNotes || "").trim().slice(0, 1000) : undefined;
    const policy = resolveSettings(r, "booking", p.locationId, barberId),
      agreement = resolveSettings(r, "money", p.locationId, barberId),
      v = {
        id: id(),
        customerId,
        client: u.guestBooking ? p.client : customer.name,
        barberId,
        locationId: p.locationId,
        date,
        start,
        duration: length,
        services: services.map((s) => ({ ...s })),
        ...appointmentPrice(services, agreement.taxBps),
        tipCents: 0,
        policy,
        agreement,
        status: "booked",
        approvalStatus: "not_requested",
        paymentStatus: "unpaid",
        appointmentNotes,
        source: p.walkIn
          ? "walk-in"
          : env.APP_MODE === "pilot"
            ? "pilot"
            : u.guestBooking ? "web" : "app",
        at: clock(),
        revision: 1,
      };
    if (policy.prepay && !p.walkIn) {
      check(
        capabilities().payments,
        "Online prepayment requires a connected payment provider. No appointment has been confirmed.",
        503,
      );
    }
    for (const [index, day] of dates.entries()) {
      const visit = index === 0 ? v : { ...v, id: id(), date: day };
      r[key("visits", visit.id)] = visit;
      appointmentEvent(r, u, visit, "Appointment booked", p.notifyCustomer !== false);
    }
    return {
      ...v,
      ...(count > 1 ? { bookedCount: count } : {}),
      ...(u.role === "customer" ? { agreement: undefined } : {}),
    };
  }
  function publicBookingOpen() {
    return ready() && (env.APP_LIVE_BOOKING === "true" || env.APP_MODE === "pilot");
  }
  function publicService(records, locationId, barberId, serviceId) {
    const barber = records[key("users", barberId)];
    const service = records[key("services", serviceId)];
    const policy = resolveSettings(records, "booking", locationId, barberId);
    if (!publicBookingOpen() || !policy.enabled || policy.prepay ||
      !barber?.active || barber.role !== "barber" ||
      !barber.locations.includes(locationId) ||
      !service?.active || service.barberId !== barberId || service.locationId !== locationId)
      return null;
    return { barber, service, policy };
  }
  async function bookingRecords() {
    if (!publicBookingOpen()) return {};
    const { records } = await (await repo()).read();
    const setupScottsdale = env.APP_SCOTTSDALE_SETUP === "true" && !records[SCOTTSDALE_MENU_SETUP];
    const setupTempe = env.APP_TEMPE_SETUP === "true" && !records[TEMPE_MENU_SETUP];
    if (!setupScottsdale && !setupTempe && records[TEMPE_ROSTER_SETUP]) return records;
    return transaction((draft) => {
      const at = clock();
      ensureTempeRoster(draft, at);
      if (setupTempe) seedTempeBooking(draft, at);
      if (setupScottsdale) {
        ensureScottsdaleRoster(draft, at);
        seedScottsdaleBooking(draft, at);
      }
      return draft;
    });
  }
  function publicCatalog(records, rememberedMobile) {
    return {
      today: dayNow(clock()),
      pilot: env.APP_MODE === "pilot",
      smsVerification: sms.enabled,
      smsRequired: sms.required,
      ...(rememberedMobile ? { rememberedMobile } : {}),
      locations: LOCATIONS.map((location) => ({
        ...location,
        barberProfiles: rows(records, "users").filter((user) => user.active && user.role === "barber" && user.locations.includes(location.id)).map(({ id, name }) => ({ id, name })),
        barbers: rows(records, "users")
          .filter((user) => user.active && user.role === "barber" && user.locations.includes(location.id))
          .map(({ name }) => name),
        services: rows(records, "services").flatMap((entry) => {
          const available = publicService(records, location.id, entry.barberId, entry.id);
          if (!available) return [];
          const { barber, service, policy } = available;
          const { taxBps } = resolveSettings(records, "money", location.id, barber.id);
          return [{
            id: service.id,
            barberId: barber.id,
            barber: barber.name,
            barberPhoto: scottsdaleBarberPhoto(barber, location.id),
            name: service.name,
            minutes: service.minutes,
            cents: service.cents,
            taxBps,
            totalCents: appointmentPrice([service], taxBps).totalCents,
            lastDate: dayNow(clock() + policy.windowDays * 86400000),
          }];
        }),
      })),
    };
  }
  function publicServiceIds(serviceIds, serviceId) {
    const ids = serviceIds ?? [serviceId];
    check(Array.isArray(ids) && ids.length && ids.length <= 10 &&
      ids.every((id) => typeof id === "string" && id.length > 0) &&
      new Set(ids).size === ids.length, "Choose up to 10 different services.");
    return ids;
  }
  function publicSelection(records, locationId, barberId, ids) {
    const available = ids.map((id) => publicService(records, locationId, barberId, id));
    check(available.every(Boolean), "A selected service is unavailable. Choose services from the same barber and shop.", 409);
    const { barber, policy } = available[0];
    const services = available.map(({ service }) => service);
    return { barber, policy, services };
  }
  // Every barber at the shop who offers all of the chosen services, matched by name.
  function anyBarberSelections(records, locationId, ids) {
    const menu = publicCatalog(records).locations
      .find((location) => location.id === locationId)?.services || [];
    const nameOf = (service) => service.name.trim().toLowerCase();
    const chosen = ids.map((id) => menu.find((service) => service.id === id));
    check(chosen.every(Boolean), "A selected service is unavailable. Choose your services again.", 409);
    const names = [...new Set(chosen.map(nameOf))];
    const selections = [...new Set(menu.map((service) => service.barberId))].flatMap((barberId) => {
      const services = names.map((name) =>
        menu.find((service) => service.barberId === barberId && nameOf(service) === name));
      return services.every(Boolean)
        ? [publicSelection(records, locationId, barberId, services.map(({ id }) => id))] : [];
    });
    check(selections.length, "No single barber offers all of these services. Choose fewer services.", 409);
    return selections;
  }
  // Open start times for one day. When several barbers are free, the one with the
  // least booked time that day gets the appointment.
  function dayOpenings(records, locationId, selections, date) {
    const openings = new Map();
    const barbers = selections.map(({ barber, services, policy }) => {
      const day = slotDay(records, barber.id, locationId, date);
      return {
        barber, day, policy,
        minutes: appointmentMinutes(services),
        booked: day.visits.reduce((total, visit) => total + visit.duration, 0),
        order: sha(date + barber.id),
      };
    }).sort((a, b) => a.booked - b.booked || (a.order < b.order ? -1 : 1));
    for (const { barber, day, policy, minutes } of barbers)
      for (let start = 0; start + minutes <= 1440; start += policy.slotMinutes) {
        if (openings.has(start)) continue;
        try {
          checkSlot(records, barber.id, locationId, date, start, minutes, null, false, day);
          openings.set(start, barber.id);
        } catch (error) {
          if (!(error instanceof PlatformError)) throw error;
        }
      }
    return [...openings].sort(([a], [b]) => a - b);
  }
  function publicTimes(records, { locationId, barberId, serviceId, serviceIds, date, soonest }) {
    let selected;
    if (serviceIds !== undefined) {
      try {
        selected = JSON.parse(serviceIds);
      } catch {
        throw new PlatformError(400, "Choose valid services.");
      }
    }
    const ids = publicServiceIds(selected, serviceId);
    const anyBarber = barberId === "any";
    const selections = anyBarber ? anyBarberSelections(records, locationId, ids)
      : [publicSelection(records, locationId, barberId, ids)];
    check(validDate(date), "Choose a valid date.");
    const result = (day, openings) => ({
      date: day,
      starts: openings.map(([start]) => start),
      ...(anyBarber ? { barberIds: openings.map(([, id]) => id) } : {}),
    });
    const first = Date.parse(date + "T12:00Z");
    for (let n = 0; n < (soonest === "1" ? 14 : 1); n++) {
      const day = new Date(first + n * 86400000).toISOString().slice(0, 10);
      const openings = dayOpenings(records, locationId, selections, day);
      if (openings.length) return result(day, openings);
    }
    return result(date, []);
  }
  const validBookingKey = (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
  function bookingReceipt(receipt, requestId) {
    const calendar = appointmentCalendar(receipt, clock());
    return {
      ...receipt,
      calendarUrl: "/api/platform/public-booking/calendar?booking=" + encodeURIComponent(requestId),
      googleCalendarUrl: calendar.googleUrl,
      outlookCalendarUrl: calendar.outlookUrl,
    };
  }
  function savePublicBooking(records, body, ip, browserToken, rememberBrowser) {
    const { requestId, locationId, barberId, serviceId, serviceIds, date, start, totalCents } = body;
    check(validBookingKey(requestId), "Reload the form and try again.");
    const name = safeText(body.name, 80);
    const email = safeText(body.email, 150).toLowerCase();
    const phone = safeText(body.phone, 30);
    const digits = phone.replace(/\D/g, "");
    check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "Enter a valid email address.");
    check(/^[+\d(). \-]+$/.test(phone) && digits.length >= 10 && digits.length <= 15,
      "Enter a phone number with area code.");
    const ids = publicServiceIds(serviceIds, serviceId);
    const operation = key("web-booking", sha(requestId));
    const digest = sha(JSON.stringify([
      name, email, phone, locationId, barberId, ids.length === 1 ? ids[0] : ids,
      date, start, totalCents,
    ]));
    if (records[operation]) {
      check(records[operation].digest === digest,
        "Start a new booking for a different appointment.", 409);
      return { receipt: bookingReceipt(records[operation].receipt, requestId) };
    }
    const throttle = key("web-rate", sha(ip || "unknown"));
    const limit = records[throttle];
    check(!limit || limit.until <= clock() || limit.count < 5,
      "Too many bookings in a short period. Call the shop for help.", 429);
    const { services, barber } = publicSelection(records, locationId, barberId, ids);
    const { taxBps } = resolveSettings(records, "money", locationId, barberId);
    check(totalCents === appointmentPrice(services, taxBps).totalCents,
      "The price changed. Review the service before booking.", 409);
    let customerId, verifiedPhone, cookie;
    const remembered = rememberedCustomer(records, browserToken);
    if (sms.required) {
      check(sms.enabled, "Text verification is temporarily unavailable.", 503);
      verifiedPhone = smsPhone(phone);
      check(verifiedPhone, "Enter a valid mobile number.");
      const alreadyVerified = remembered?.session.verifiedPhone === verifiedPhone;
      if (!alreadyVerified) sms.take(records, body.challengeId, "booking", undefined, verifiedPhone);
      const user = verifiedCustomer(records, verifiedPhone, { name, email });
      customerId = user.id;
      if (!alreadyVerified && rememberBrowser) cookie = rememberCustomer(records, user, verifiedPhone, browserToken).cookie;
    } else {
      customerId = id();
      records[key("customers", customerId)] = {
        id: customerId, name, email, phone, notes: "", marketingConsent: false, at: clock(),
      };
    }
    let visit;
    try {
      visit = bookVisit(records, { id: customerId, role: "customer", guestBooking: true }, {
        locationId, barberId, date, start, client: name, serviceIds: ids,
      });
    } catch (error) {
      // Lets the booking page offer other times instead of leaving the customer stuck.
      if (error instanceof PlatformError && error.status === 409) error.code = "slot_taken";
      throw error;
    }
    const accountReady = sms.required && validBookingKey(body.accountHandoff);
    if (accountReady) {
      for (const [recordKey, value] of entries(records, "booking-handoffs")) {
        if (value.expiresAt <= clock()) delete records[recordKey];
      }
      const handoffKey = key("booking-handoffs", sha(body.accountHandoff));
      records[handoffKey] ||= { userId: customerId, verifiedPhone, expiresAt: clock() + 20 * 60000 };
    }
    const receipt = {
      id: visit.id,
      accountReady,
      locationId,
      barber: barber.name,
      barberPhoto: scottsdaleBarberPhoto(barber, locationId),
      service: services.map((service) => service.name).join(", "),
      services: services.map(({ name, minutes }) => ({ name, minutes })),
      date: visit.date,
      start: visit.start,
      minutes: visit.duration,
      totalCents: visit.totalCents,
      pilot: visit.source === "pilot",
    };
    records[operation] = { digest, receipt };
    records[throttle] = limit?.until > clock()
      ? { ...limit, count: limit.count + 1 } : { until: clock() + 600000, count: 1 };
    return { receipt: bookingReceipt(receipt, requestId), cookie };
  }
  function thread(r, customerId, barberId) {
    let t = rows(r, "threads").find(
      (t) => t.customerId === customerId && t.barberId === barberId,
    );
    if (!t) {
      t = { id: id(), customerId, barberId, at: clock() };
      r[key("threads", t.id)] = t;
    }
    return t;
  }
  function appointmentEvent(r, u, v, event, notifyCustomer = true) {
    if (!v.customerId) return;
    const t = thread(r, v.customerId, v.barberId),
      m = {
        id: id(),
        threadId: t.id,
        senderId: u.id,
        text: event,
        at: clock(),
        readBy: [u.id],
        appointment: {
          id: v.id,
          date: v.date,
          start: v.start,
          barberId: v.barberId,
          locationId: v.locationId,
          status: v.status,
          totalCents: v.totalCents,
        },
      };
    r[key("messages", m.id)] = m;
    notify(
      r,
      [
        ...(notifyCustomer ? [v.customerId] : []),
        v.barberId,
        ...(v.policy?.notifyOwner ? owners(r) : []),
      ].filter((x) => x !== u.id),
      "booking",
      event,
      `${v.client} · ${v.date}`,
      { visitId: v.id, threadId: t.id },
    );
  }
  // The newest records, oldest first.
  const latest = (list, count) => list.sort((a, b) => a.at - b.at).slice(-count);
  function usable(r, u, type) {
    if (type === "users")
      return rows(r, "users")
        .filter(
          (x) =>
            x.active && x.role !== "platform-admin" &&
            (u.role !== "customer" || !x.rosterOnly) &&
            (u.role === "owner" || x.id === u.id || x.role === "barber"),
        )
        .map((x) => {
          const person = sanitizeUser(x);
          // Customers see who their barber is, never the barber's own contact details.
          return u.role === "customer" && x.id !== u.id
            ? { ...person, email: undefined, phone: undefined, availabilityLocked: undefined } : person;
        });
    if (type === "customers") {
      if (u.role === "owner") return rows(r, type);
      if (u.role !== "barber")
        return rows(r, type).filter((x) => x.userId === u.id)
          .map((x) => ({ ...x, notes: undefined, importedDetails: undefined }));
      const mine = rows(r, "visits").filter((v) => v.barberId === u.id);
      const clients = new Set([
        ...mine.map((v) => v.customerId),
        ...rows(r, "threads").filter((t) => t.barberId === u.id).map((t) => t.customerId),
      ]);
      const contactAccess = (locationId) =>
        resolveSettings(r, "booking", locationId, u.id).allowContactAccess;
      const contactShops = new Set(LOCATIONS.map((l) => l.id).filter(contactAccess));
      const contactClients = new Set(
        mine.filter((v) => contactShops.has(v.locationId)).map((v) => v.customerId),
      );
      const allContacts = contactAccess(null);
      return rows(r, type)
        .filter((x) => x.userId === u.id || x.createdBy === u.id || clients.has(x.id))
        .map((x) => ({
          ...x,
          importedDetails: undefined,
          ...(allContacts || contactClients.has(x.id) ? {} : { email: undefined, phone: undefined }),
        }));
    }
    if (type === "visits")
      return rows(r, type)
        .filter((v) => allowed(u, v))
        .map((v) => {
          if (u.role !== "customer")
            return {
              ...v,
              ...(!v.shareNotesWithBarber ? { customerNotes: undefined } : {}),
              ...(u.role === "owner" ? { customerFeedback: r[key("visit-feedback", v.id)] } : {}),
            };
          const barber = r[key("users", v.barberId)];
          return {
            ...v,
            agreement: undefined,
            appointmentNotes: undefined,
            barberName: barber?.name,
            barberPhoto: barber && scottsdaleBarberPhoto(barber, v.locationId),
            customerFeedback: r[key("visit-feedback", v.id)],
          };
        });
    if (type === "blocks")
      return rows(r, type)
        .map((x) =>
          u.role === "customer"
            ? {
                id: x.id,
                barberId: x.barberId,
                date: x.date,
                start: x.start,
                end: x.end,
                reason: "Unavailable",
              }
            : x,
        )
        .filter(
          (x) =>
            u.role === "owner" || u.role === "customer" || x.barberId === u.id,
        );
    if (type === "services")
      return rows(r, type).filter(
        (x) => (x.active || u.role === "owner" || x.barberId === u.id) &&
          (u.role !== "customer" || !r[key("users", x.barberId)]?.rosterOnly),
      );
    if (type === "threads")
      return rows(r, type).filter(
        (t) =>
          u.role === "owner" || t.customerId === u.id || t.barberId === u.id,
      );
    if (type === "messages") {
      const ids = new Set(usable(r, u, "threads").map((x) => x.id));
      return rows(r, type).filter((x) => ids.has(x.threadId));
    }
    if (type === "settings")
      return rows(r, type).filter(
        (x) =>
          u.role === "owner" ||
          (x.scope === "organization" &&
            ["business", "booking", "availability", "retention"].includes(
              x.group,
            )) ||
          (x.scope.startsWith("location/") && x.group !== "money") ||
          x.scope === "barber/" + u.id ||
          x.scope === "user/" + u.id,
      );
    if (type === "notifications")
      return latest(rows(r, type).filter((x) => x.userId === u.id), 200);
    if (type === "media")
      return rows(r, type)
        .filter(
          (x) =>
            x.visibility === "public" ||
            x.ownerId === u.id ||
            (u.role === "owner" && x.publicationRequested) ||
            (u.role === "barber" && x.barberId === u.id && x.sharedWithBarber),
        )
        .map(({ data, ...meta }) => meta);
    if (type === "ledger")
      return rows(r, type).filter(
        (x) =>
          u.role === "owner" || x.barberId === u.id || x.customerId === u.id,
      ).map((x) => u.role === "customer"
        ? { ...x, barberCents: undefined, shopCents: undefined, agreement: undefined } : x);
    if (type === "requests") return [];
    if (type === "rentals" && u.role === "barber")
      return rows(r, type).filter((x) => x.barberId === u.id);
    if (
      [
        "campaigns",
        "jobs",
        "rentals",
        "audit",
        "outbox",
        "invitations",
      ].includes(type)
    ) {
      if (u.role !== "owner") return [];
      if (type === "outbox") return latest(rows(r, type), 100);
      if (type === "audit")
        return latest(rows(r, type), 100)
          .map((x) => ({ ...x, oldValue: undefined, newValue: undefined }));
      return rows(r, type).map((x) =>
        type === "invitations" ? { ...x, tokenHash: undefined } : x,
      );
    }
    return [];
  }
  async function authenticate(req) {
    const bearer = String(req.headers?.authorization || "").replace(
      /^Bearer /,
      "",
    );
    const token = bearer || customerCookieToken(req);
    check(token && token.length < 200, "Sign in to Hairflix.", 401);
    const { records } = await (await repo()).read();
    if (!bearer) {
      check(req.method === "GET" || req.headers?.origin, "This web origin is not authorized.", 403);
      const remembered = rememberedCustomer(records, token);
      check(remembered, "Session expired. Sign in again.", 401);
      return { user: remembered.user, token, browserSession: true };
    }
    const session = records[key("sessions", sha(token))],
      u = session && records[key("users", session.userId)];
    check(
      session?.expiresAt > clock() && !session.verifiedPhone && u?.active &&
        (u.role !== "platform-admin" || u.phone === sms.adminPhone),
      "Session expired. Sign in again.",
      401,
    );
    return { user: hairflixAccess(u), token };
  }
  async function action(r, u, input) {
    const sessionId = u.sessionId;
    u = { ...hairflixAccess(r[key("users", u.id)]), sessionId };
    check(
      r[key("sessions", sessionId)]?.expiresAt > clock(),
      "Session expired. Sign in again.",
      401,
    );
    check(u?.active, "Your account is inactive.", 403);
    const { type, payload: p = {} } = input;
    check(typeof type === "string", "Choose an action.");
    if (type === "settings.save") {
      const { group, scope } = p;
      check(typeof scope === "string", "Choose a settings scope.");
      if (scope.startsWith("user/"))
        check(
          scope === "user/" + u.id && group === "notifications",
          "Only your notification preferences are editable.",
          403,
        );
      else if (u.role !== "owner") {
        check(
          u.role === "barber" &&
            scope === "barber/" + u.id &&
            ["profile", "availability"].includes(group),
          "Owner-managed setting.",
          403,
        );
        if (group === "profile") {
          const old =
            r[key("settings", scope + "/" + group)]?.value || DEFAULTS.profile;
          check(
            JSON.stringify(p.value.locationIds) ===
              JSON.stringify(old.locationIds) &&
              p.value.employment === old.employment,
            "Only the owner changes assignments or employment.",
            403,
          );
        }
      } else
        check(
          scope === "organization" ||
            (scope.startsWith("location/") &&
              LOCATIONS.some((l) => "location/" + l.id === scope)) ||
            (scope.startsWith("barber/") &&
              r[key("users", scope.slice(7))]?.role === "barber"),
          "Invalid scope.",
        );
      const k = key("settings", scope + "/" + group),
        old = r[k];
      check(
        (old?.revision || 0) === p.revision,
        "This setting changed on another device. Refresh before saving.",
        409,
      );
      const value = validateSettings(group, p.value);
      if (u.role === "barber" && group === "availability")
        check(
          !r[key("users", u.id)].availabilityLocked,
          "The owner manages your working hours.",
          403,
        );
      if (group === "profile" && scope.startsWith("barber/")) {
        const b = r[key("users", scope.slice(7))];
        check(value.name.trim(), "Profile name is required.");
        if (u.role === "owner") {
          check(
            !rows(r, "visits").some(
              (v) =>
                v.barberId === b.id &&
                ["booked", "needs_reassignment", "in_service"].includes(
                  v.status,
                ) &&
                !value.locationIds.includes(v.locationId),
            ),
            "Resolve active appointments before changing locations.",
            409,
          );
          b.locations = value.locationIds;
        }
        b.name = value.name;
        b.phone = value.phone;
      }

      if (group === "availability") {
        const affected = rows(r, "visits").filter(
          (v) =>
            v.status === "booked" &&
            (scope === "organization" ||
              scope === "location/" + v.locationId ||
              scope === "barber/" + v.barberId),
        );
        for (const v of affected) {
          const h = value.week[new Date(v.date + "T12:00Z").getUTCDay()];
          check(
            h &&
              !value.closedDates.includes(v.date) &&
              v.start >= h[0] &&
              v.start + v.duration <= h[1],
            "Working hours would conflict with existing appointments. Resolve them first.",
            409,
          );
        }
      }
      const saved = {
        id: scope + "/" + group,
        scope,
        group,
        value,
        revision: (old?.revision || 0) + 1,
        updatedAt: clock(),
        updatedBy: u.id,
      };
      r[k] = saved;
      audit(r, u, "settings.changed", saved.id, old?.value || null, value);
      if (scope.startsWith("barber/"))
        notify(
          r,
          [scope.slice(7)].filter((x) => x !== u.id),
          "settings",
          "Your shop settings changed",
          group,
          { settingsId: saved.id },
        );
      return saved;
    }
    if (type === "barber.favorite") {
      const barber = r[key("users", p.barberId)];
      check(u.role === "customer" && barber?.role === "barber" && barber.active, "Choose an active barber.", 403);
      check(typeof p.saved === "boolean", "Choose whether to save this barber.");
      const user = r[key("users", u.id)];
      const favorites = new Set(user.favoriteBarbers || []);
      if (p.saved) {
        check(favorites.has(barber.id) || favorites.size < 50, "Remove a favorite before adding another.");
        favorites.add(barber.id);
      } else favorites.delete(barber.id);
      user.favoriteBarbers = [...favorites];
      return { saved: p.saved };
    }
    if (type === "user.update") {
      const target = r[key("users", p.id || u.id)];
      check(
        target && target.role !== "platform-admin" && (u.role === "owner" || target.id === u.id),
        "Not allowed.",
        403,
      );
      const old = sanitizeUser(target);
      if (p.name !== undefined) target.name = safeText(p.name, 80);
      if (p.phone !== undefined) target.phone = String(p.phone).slice(0, 30);
      if (u.role === "owner" && target.id !== u.id) {
        if (p.active !== undefined) {
          check(
            p.active ||
              !rows(r, "visits").some(
                (v) =>
                  v.barberId === target.id &&
                  ["booked", "needs_reassignment", "in_service"].includes(
                    v.status,
                  ),
              ),
            "Reassign or resolve active appointments before deactivating this barber.",
            409,
          );
          target.active = !!p.active;
        }
        if (p.availabilityLocked !== undefined)
          target.availabilityLocked = !!p.availabilityLocked;
        if (p.locations) {
          check(
            p.locations.length &&
              p.locations.every((x) => LOCATIONS.some((l) => l.id === x)),
            "Choose current locations.",
          );
          check(
            !rows(r, "visits").some(
              (v) =>
                v.barberId === target.id &&
                ["booked", "needs_reassignment", "in_service"].includes(
                  v.status,
                ) &&
                !p.locations.includes(v.locationId),
            ),
            "Resolve active appointments before changing locations.",
            409,
          );
          target.locations = p.locations;
          const profile =
            r[key("settings", "barber/" + target.id + "/profile")];
          if (profile) {
            profile.value.locationIds = p.locations;
            profile.revision++;
          }
        }
      }
      const customer = r[key("customers", target.id)];
      if (customer) {
        customer.name = target.name;
        customer.phone = target.phone || "";
      }
      audit(r, u, "user.updated", target.id, old, sanitizeUser(target));
      return sanitizeUser(target);
    }
    if (type === "invite.create") {
      requireOwner(u);
      check(["barber", "owner"].includes(p.role), "Choose a staff role.");
      check(
        typeof p.email === "string" &&
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email),
        "Enter email.",
      );
      const rosterBarber = p.barberId ? r[key("users", p.barberId)] : null;
      if (p.barberId)
        check(
          p.role === "barber" && rosterBarber?.active && rosterBarber.rosterOnly,
          "Choose a barber who still needs sign-in access.",
        );
      const code = randomBytes(24).toString("base64url"),
        invite = {
          id: id(),
          email: p.email.toLowerCase(),
          name: rosterBarber?.name || safeText(p.name, 80),
          role: p.role,
          locations: rosterBarber?.locations ||
            (p.locations || ["scottsdale"]).filter((x) =>
              LOCATIONS.some((l) => l.id === x),
            ),
          barberId: rosterBarber?.id,
          tokenHash: sha(code),
          expiresAt: clock() + 7 * 86400000,
          at: clock(),
          used: false,
        };
      r[key("invitations", invite.id)] = invite;
      audit(r, u, "invite.created", invite.id, null, {
        email: invite.email,
        role: invite.role,
      });
      return { ...invite, tokenHash: undefined, code };
    }
    if (type === "service.save") {
      requireStaff(u);
      const barberId = u.role === "owner" ? p.barberId : u.id,
        b = r[key("users", barberId)];
      check(b?.role === "barber" && b.active, "Choose a barber.");
      if (u.role === "barber")
        check(
          resolveSettings(r, "booking", p.locationId, barberId)
            .allowBarberPrices,
          "The owner manages service prices.",
          403,
        );
      checkLocation({ ...u, locations: b.locations }, p.locationId);
      check(
        b.locations.includes(p.locationId),
        "Barber is not assigned to that shop.",
      );
      check(
        Number.isInteger(p.cents) &&
          p.cents >= 0 &&
          p.cents <= 100000 &&
          Number.isInteger(p.minutes) &&
          p.minutes >= 5 &&
          p.minutes <= 240,
        "Check price and duration.",
      );
      const sid = p.id || id(),
        old = r[key("services", sid)];
      check(
        !old || u.role === "owner" || old.barberId === u.id,
        "Not your service.",
        403,
      );
      check(
        !old || p.revision === old.revision,
        "Service changed. Refresh first.",
        409,
      );
      const value = {
        id: sid,
        barberId,
        locationId: p.locationId,
        name: safeText(p.name, 90),
        description: String(p.description || "").slice(0, 350),
        icon: [
          "cut",
          "beard",
          "razor",
          "face",
          "brow",
          "wax",
          "kids",
          "dryer",
        ].includes(p.icon)
          ? p.icon
          : "cut",
        category: String(p.category || "Haircuts").slice(0, 60),
        cents: p.cents,
        minutes: p.minutes,
        active: p.active !== false,
        revision: (old?.revision || 0) + 1,
      };
      r[key("services", sid)] = value;
      audit(r, u, "service.saved", sid, old || null, value);
      return value;
    }
    if (type === "customer.save") {
      requireStaff(u);
      const cid = p.id || id(),
        old = r[key("customers", cid)];
      check(
        u.role === "owner" ||
          !old ||
          rows(r, "visits").some(
            (v) => v.customerId === cid && v.barberId === u.id,
          ),
        "Customer access denied.",
        403,
      );
      check(
        !old || u.role === "owner",
        "The owner manages existing customer contact records.",
        403,
      );
      const c = {
        ...old,
        id: cid,
        createdBy: old?.createdBy || u.id,
        name: safeText(p.name, 80),
        phone: String(p.phone || "").slice(0, 30),
        email: String(p.email || "").slice(0, 150),
        notes: String(p.notes || "").slice(0, 1000),
        marketingConsent: old?.marketingConsent || false,
        at: old?.at || clock(),
      };
      r[key("customers", cid)] = c;
      return c;
    }
    if (type === "customer.merge") {
      requireOwner(u);
      const a = r[key("customers", p.keepId)],
        b = r[key("customers", p.removeId)];
      check(
        a && b && a.id !== b.id && !a.userId && !b.userId,
        "Choose two imported customer records. Account-linked identities cannot be automatically merged.",
      );
      for (const type of ["visits", "threads", "ledger"])
        for (const v of rows(r, type))
          if (v.customerId === b.id) {
            v.customerId = a.id;
            if (type === "visits") v.client = a.name;
          }
      a.marketingConsent = a.marketingConsent && b.marketingConsent;
      a.contactOptOut = Object.fromEntries(
        ["email", "sms", "push"].map((k) => [
          k,
          !!a.contactOptOut?.[k] || !!b.contactOptOut?.[k],
        ]),
      );
      r[key("customers", b.id)] = undefined;
      delete r[key("customers", b.id)];
      audit(r, u, "customer.merged", a.id, b, a);
      return a;
    }
    if (type === "customers.import") {
      requireOwner(u);
      check(
        Array.isArray(p.rows) && p.rows.length > 0 && p.rows.length <= 5000,
        "Import 1–5,000 rows at a time.",
      );
      const result = {
        id: id(),
        kind: "customer-import",
        at: clock(),
        created: 0,
        duplicates: 0,
        rejected: [],
      };
      const normalizePhone = (value) => {
        const digits = String(value || "").replace(/\D/g, "");
        return digits.length === 10
          ? "+1" + digits
          : digits.length === 11 && digits.startsWith("1")
            ? "+" + digits
            : digits
              ? "+" + digits
              : "";
      };
      const emailIndex = new Map(),
        phoneIndex = new Map();
      for (const c of rows(r, "customers")) {
        if (c.email) emailIndex.set(c.email.toLowerCase(), c);
        if (c.phone) phoneIndex.set(normalizePhone(c.phone), c);
      }
      const metadata = [
        "lastVisitDate",
        "lastVisitLocation",
        "locations",
        "lastService",
        "lastBarber",
        "lastPaymentMethod",
        "lastTipAmount",
        "acquisitionChannel",
        "emailOptOut",
        "smsOptOut",
        "pushOptOut",
      ];
      const optedOut = (value) =>
        ["true", "yes", "1", "y"].includes(
          String(value || "")
            .trim()
            .toLowerCase(),
        );
      for (let i = 0; i < p.rows.length; i++) {
        const row = p.rows[i];
        if (!row || typeof row !== "object" || Array.isArray(row)) {
          result.rejected.push({ row: i + 1, error: "Invalid customer row." });
          continue;
        }
        const name = String(row.name || "").trim(),
          email = String(row.email || "")
            .trim()
            .toLowerCase(),
          phone = normalizePhone(row.phone);
        if (
          !name ||
          name.length > 80 ||
          email.length > 150 ||
          (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
          (phone && (phone.length < 8 || phone.length > 16))
        ) {
          result.rejected.push({
            row: i + 1,
            error: "Check name, email and phone format.",
          });
          continue;
        }
        const matches = [emailIndex.get(email), phoneIndex.get(phone)].filter(
          Boolean,
        );
        const suppressions = {
          email: optedOut(row.emailOptOut),
          sms: optedOut(row.smsOptOut),
          push: optedOut(row.pushOptOut),
        };
        if (matches.length) {
          result.duplicates++;
          for (const c of new Set(matches)) {
            c.contactOptOut = {
              email: !!c.contactOptOut?.email || suppressions.email,
              sms: !!c.contactOptOut?.sms || suppressions.sms,
              push: !!c.contactOptOut?.push || suppressions.push,
            };
          }
          continue;
        }
        const importedDetails = Object.fromEntries(
          metadata
            .filter((k) => row[k] !== undefined)
            .map((k) => [k, String(row[k]).slice(0, 1000)]),
        );
        const c = {
          id: id(),
          name,
          email,
          phone,
          notes: String(row.notes || "").slice(0, 2000),
          importedDetails,
          contactOptOut: suppressions,
          marketingConsent: false,
          at: clock(),
        };
        r[key("customers", c.id)] = c;
        if (email) emailIndex.set(email, c);
        if (phone) phoneIndex.set(phone, c);
        result.created++;
      }
      audit(r, u, "customers.imported", result.id, null, {
        created: result.created,
        duplicates: result.duplicates,
        rejected: result.rejected.length,
      });
      r[key("jobs", result.id)] = result;
      notify(
        r,
        [u.id],
        "job",
        "Customer import completed",
        `${result.created} added, ${result.duplicates} duplicates skipped, ${result.rejected.length} rejected.`,
        { jobId: result.id },
      );
      return result;
    }
    if (type === "visit.book") return bookVisit(r, u, p);
    if (type === "visit.feedback") {
      const visit = r[key("visits", p.id)];
      check(u.role === "customer" && visit?.customerId === u.id, "This visit is private.", 403);
      check(visit.status === "completed", "You can leave feedback after your visit.", 409);
      check(Number.isInteger(p.rating) && p.rating >= 1 && p.rating <= 5, "Choose a rating from 1 to 5.");
      check(typeof p.note === "string" && p.note.length <= 1000, "Keep feedback to 1,000 characters.");
      const feedback = { rating: p.rating, note: p.note.trim(), at: clock() };
      const feedbackKey = key("visit-feedback", visit.id);
      if (!r[feedbackKey]) notify(r, owners(r), "feedback", "New private visit feedback", "Open the visit to read the feedback.", { visitId: visit.id });
      r[feedbackKey] = feedback;
      return feedback;
    }
    const visitActions = [
      "visit.cancel",
      "visit.reschedule",
      "visit.reassign",
      "visit.start",
      "visit.request",
      "visit.approve",
      "visit.ticket",
      "visit.cash",
      "visit.approveInPerson",
      "visit.reward",
      "visit.noShow",
    ];
    if (visitActions.includes(type)) {
      const v = r[key("visits", p.id)];
      checkAppointment(r, u, v);
      if (p.revision !== undefined)
        check(
          v.revision === p.revision,
          "Appointment changed. Refresh first.",
          409,
        );
      const old = structuredClone(v);
      const now = clock();
      if (type === "visit.noShow") {
        requireStaff(u);
        check(
          v.status === "booked" &&
            now >= dateTime(v.date, v.start) + 15 * 60000,
          "Mark no-shows only after a 15-minute grace period.",
        );
        v.status = "no_show";
        v.noShowAt = now;
        appointmentEvent(r, u, v, "Appointment marked as no-show");
      }
      if (type === "visit.cancel") {
        check(
          ["booked", "needs_reassignment"].includes(v.status),
          "Only an unstarted visit can be cancelled.",
        );
        if (u.role === "customer")
          check(
            now < dateTime(v.date, v.start),
            "Contact the shop after your appointment starts.",
          );
        v.cancellationLate =
          now >
          dateTime(v.date, v.start) - v.policy.cancellationHours * 3600000;
        v.status = "cancelled";
        v.cancelledBy = u.id;
        v.cancelledAt = now;
        v.refundStatus =
          v.paymentStatus === "paid" ? "review_required" : "not_needed";
        appointmentEvent(r, u, v, "Appointment cancelled");
      }
      if (type === "visit.reschedule" || type === "visit.reassign") {
        check(
          ["booked", "needs_reassignment"].includes(v.status),
          "Only an unstarted visit can move.",
        );
        if (u.role === "customer")
          check(
            v.policy.allowReschedule &&
              now <=
                dateTime(v.date, v.start) - v.policy.rescheduleHours * 3600000,
            "Contact the shop to reschedule inside the notice window.",
          );
        if (type === "visit.reassign") requireOwner(u);
        const bid = type === "visit.reassign" ? p.barberId : v.barberId;
        checkSlot(
          r,
          bid,
          v.locationId,
          p.date || v.date,
          p.start ?? v.start,
          v.duration,
          v.id,
        );
        v.history = [
          ...(v.history || []),
          {
            date: v.date,
            start: v.start,
            barberId: v.barberId,
            by: u.id,
            at: now,
          },
        ];
        v.date = p.date || v.date;
        v.start = p.start ?? v.start;
        if (type === "visit.reassign" && v.barberId !== bid) {
          v.agreement = {
            ...resolveSettings(r, "money", v.locationId, bid),
            taxBps: v.agreement.taxBps,
          };
          notify(
            r,
            [v.barberId].filter((x) => x !== u.id),
            "booking",
            "Appointment reassigned",
            v.client + " · " + v.date,
            {},
          );
        }
        v.barberId = bid;
        v.status = "booked";
        appointmentEvent(
          r,
          u,
          v,
          type === "visit.reassign"
            ? "Barber reassigned · booked price retained"
            : "Appointment rescheduled",
        );
      }
      if (type === "visit.start") {
        requireStaff(u);
        check(v.status === "booked", "Choose a booked visit.");
        v.status = "in_service";
      }
      if (type === "visit.ticket") {
        requireStaff(u);
        check(
          u.role === "owner" ||
            resolveSettings(r, "booking", v.locationId, v.barberId)
              .allowBarberPrices,
          "The owner manages ticket edits.",
          403,
        );
        check(
          v.status === "in_service",
          "Only an in-progress ticket can be edited.",
        );
        check(
          Array.isArray(p.lines) && p.lines.length && p.lines.length <= 15,
          "Add ticket services.",
        );
        for (const l of p.lines)
          check(
            typeof l.name === "string" &&
              l.name.length <= 90 &&
              Number.isInteger(l.cents) &&
              l.cents >= 0 &&
              l.cents <= 100000 &&
              Number.isInteger(l.minutes) &&
              l.minutes >= 5 &&
              l.minutes <= 240,
            "Invalid service line.",
          );
        const length = p.lines.reduce((n, l) => n + l.minutes, 0);
        if (length !== v.duration)
          checkSlot(
            r,
            v.barberId,
            v.locationId,
            v.date,
            v.start,
            length,
            v.id,
            "existing",
          );
        v.services = p.lines.map((l) => ({
          id: l.id || id(),
          name: l.name,
          cents: l.cents,
          minutes: l.minutes,
        }));
        v.duration = length;
        v.subtotalCents = v.services.reduce((n, l) => n + l.cents, 0);
        v.taxCents = Math.round((v.subtotalCents * v.agreement.taxBps) / 10000);
        v.creditCents = Math.min(v.creditCents || 0, v.subtotalCents);
        v.totalCents = v.subtotalCents + v.taxCents - v.creditCents;
        v.approvalStatus = "not_requested";
      }
      if (type === "visit.request") {
        requireStaff(u);
        check(v.status === "in_service", "Start the visit first.");
        v.status = "completed";
        v.approvalStatus = "requested";
        appointmentEvent(r, u, v, "Final ticket ready for approval");
      }
      if (type === "visit.approve") {
        check(
          u.role === "customer" && v.customerId === u.id,
          "The customer must approve their ticket.",
          403,
        );
        check(
          v.status === "completed" && v.approvalStatus === "requested",
          "Review the latest ticket.",
        );
        check(
          Number.isInteger(p.tipCents) &&
            p.tipCents >= 0 &&
            p.tipCents <= 100000,
          "Choose a valid optional tip.",
        );
        v.tipCents = p.tipCents;
        v.totalCents =
          v.subtotalCents + v.taxCents + p.tipCents - (v.creditCents || 0);
        v.approvalStatus = "approved";
        v.approvedAt = clock();
        notify(
          r,
          [v.barberId],
          "ticket",
          "Customer approved the ticket",
          v.client,
          { visitId: v.id },
        );
      }
      if (type === "visit.reward") {
        requireStaff(u);
        check(
          v.status === "in_service" &&
            v.paymentStatus === "unpaid" &&
            !v.rewardId,
          "Apply a reward to an in-progress ticket before approval.",
        );
        const reward = r[key("ledger", p.rewardId)];
        check(
          reward?.kind === "loyalty-reward" &&
            reward.customerId === v.customerId &&
            !reward.redeemedAt &&
            !reward.reservedVisitId,
          "Choose an unused reward for this customer.",
        );
        v.rewardId = reward.id;
        v.creditCents = Math.min(reward.amountCents, v.subtotalCents);
        v.totalCents -= v.creditCents;
        reward.reservedVisitId = v.id;
      }
      if (type === "visit.approveInPerson") {
        requireStaff(u);
        check(
          !r[key("users", v.customerId)],
          "Account holders must approve their own ticket.",
          403,
        );
        check(
          v.status === "completed" &&
            v.approvalStatus === "requested" &&
            p.confirm === true,
          "Confirm customer approval in person.",
        );
        check(
          Number.isInteger(p.tipCents) &&
            p.tipCents >= 0 &&
            p.tipCents <= 100000,
          "Invalid tip.",
        );
        v.tipCents = p.tipCents;
        v.totalCents =
          v.subtotalCents + v.taxCents + v.tipCents - (v.creditCents || 0);
        v.approvalStatus = "approved";
        v.approvalSource = "staff_attested_in_person";
        v.approvedAt = clock();
        v.approvalRecordedBy = u.id;
      }
      if (type === "visit.cash") {
        requireStaff(u);
        check(
          v.status === "completed" &&
            v.approvalStatus === "approved" &&
            v.paymentStatus === "unpaid",
          "Approve the final ticket before recording cash.",
        );
        check(
          v.agreement.paymentMethods.includes("cash"),
          "Cash is not an enabled payment method.",
        );
        check(
          p.amountCents === v.totalCents,
          "Cash amount must match the approved total.",
        );
        v.paymentStatus = "paid";
        v.paymentSource = "staff_recorded_cash";
        v.paidAt = clock();
        if (v.rewardId) {
          const reward = r[key("ledger", v.rewardId)];
          check(
            reward?.reservedVisitId === v.id && !reward.redeemedAt,
            "Reward reservation changed.",
            409,
          );
          reward.redeemedAt = clock();
          reward.redeemedBy = u.id;
          reward.appliedCreditCents = v.creditCents;
        }
        const share =
            v.agreement.rentalMode === "rent"
              ? v.subtotalCents
              : Math.round((v.subtotalCents * v.agreement.barberPercent) / 100),
          entry = {
            id: id(),
            kind: "service",
            visitId: v.id,
            customerId: v.customerId,
            barberId: v.barberId,
            locationId: v.locationId,
            amountCents: v.totalCents,
            serviceCents: v.subtotalCents,
            taxCents: v.taxCents,
            tipCents: v.tipCents,
            barberCents: share + v.tipCents,
            shopCents: v.subtotalCents - share - (v.creditCents || 0),
            shopFundedCreditCents: v.creditCents || 0,
            source: "staff_recorded_cash",
            at: clock(),
          };
        r[key("ledger", entry.id)] = entry;
        const retention = resolveSettings(r, "retention", v.locationId);
        if (retention.loyaltyEnabled) {
          const stamp = {
            id: id(),
            kind: "loyalty-earned",
            visitId: v.id,
            customerId: v.customerId,
            barberId: v.barberId,
            locationId: v.locationId,
            amountCents: 0,
            at: clock(),
          };
          r[key("ledger", stamp.id)] = stamp;
          const earned = rows(r, "ledger").filter(
            (x) => x.kind === "loyalty-earned" && x.customerId === v.customerId,
          ).length;
          if (earned % retention.loyaltyVisits === 0) {
            const reward = {
              id: id(),
              kind: "loyalty-reward",
              customerId: v.customerId,
              barberId: v.barberId,
              locationId: v.locationId,
              amountCents: retention.loyaltyRewardCents,
              at: clock(),
            };
            r[key("ledger", reward.id)] = reward;
            notify(
              r,
              [v.customerId],
              "loyalty",
              "Your loyalty reward is ready",
              `Credit: $${(reward.amountCents / 100).toFixed(2)}`,
              { rewardId: reward.id },
            );
          }
        }
        notify(
          r,
          [v.customerId, ...owners(r)].filter((x) => x !== u.id),
          "payment",
          "Cash payment recorded",
          v.client,
          { visitId: v.id },
        );
      }
      v.revision++;
      audit(r, u, type, v.id, old, v);
      return {
        ...v,
        ...(u.role === "customer" ? { agreement: undefined, appointmentNotes: undefined } : {}),
        ...(u.role !== "customer" && !v.shareNotesWithBarber
          ? { customerNotes: undefined }
          : {}),
      };
    }
    if (type === "block.save" || type === "absence") {
      requireStaff(u);
      const bid = u.role === "owner" ? p.barberId : u.id;
      check(r[key("users", bid)]?.role === "barber", "Choose a barber.");
      check(
        validDate(p.from) &&
          validDate(p.through || p.from) &&
          p.from >= dayNow(clock()) &&
          (p.through || p.from) >= p.from,
        "Choose a valid date range.",
      );
      const start = p.fullDay || type === "absence" ? 0 : p.start,
        end = p.fullDay || type === "absence" ? 1440 : p.end;
      check(
        Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 0 &&
          end <= 1440 &&
          end > start &&
          start % 15 === 0 &&
          end % 15 === 0,
        "Use valid quarter-hour times.",
      );
      const dates = [];
      for (
        let date = p.from;
        date <= (p.through || p.from);
        date = new Date(Date.parse(date + "T12:00Z") + 86400000)
          .toISOString()
          .slice(0, 10)
      ) {
        check(dates.length < 90, "Block at most 90 days at a time.");
        dates.push(date);
      }
      for (const date of dates) {
        const affected = rows(r, "visits").filter(
          (v) =>
            v.barberId === bid &&
            v.date === date &&
            v.status === "booked" &&
            overlap(start, end, v.start, v.start + v.duration),
        );
        if (type === "absence") {
          for (const v of affected) {
            v.status = "needs_reassignment";
            v.revision++;
          }
          notify(
            r,
            owners(r),
            "absence",
            "Barber absence needs attention",
            `${date} · ${affected.length} appointments`,
            { date, barberId: bid },
          );
        } else
          check(
            !affected.length,
            "Appointments overlap this time off. Resolve them first.",
            409,
          );
        check(
          !rows(r, "blocks").some(
            (b) =>
              b.barberId === bid &&
              b.date === date &&
              overlap(start, end, b.start, b.end),
          ),
          "This time is already blocked.",
          409,
        );
        const block = {
          id: id(),
          barberId: bid,
          date,
          start,
          end,
          reason: String(p.reason || "Time off").slice(0, 100),
          kind: type === "absence" ? "absence" : "break",
          at: clock(),
        };
        r[key("blocks", block.id)] = block;
      }
      audit(r, u, type, bid, null, { dates, start, end });
      return { blocked: dates.length };
    }
    if (type === "block.remove") {
      requireStaff(u);
      const b = r[key("blocks", p.id)];
      check(
        b && (u.role === "owner" || b.barberId === u.id),
        "Not your block.",
        403,
      );
      delete r[key("blocks", b.id)];
      audit(r, u, type, b.id, b, null);
      return { removed: true };
    }
    if (type === "message.send") {
      const t = r[key("threads", p.threadId)];
      check(
        t &&
          (u.role === "owner" || t.customerId === u.id || t.barberId === u.id),
        "Thread access denied.",
        403,
      );
      const m = {
        id: id(),
        threadId: t.id,
        senderId: u.id,
        text: safeText(p.text),
        readBy: [u.id],
        at: clock(),
      };
      r[key("messages", m.id)] = m;
      notify(
        r,
        [
          t.customerId,
          ...(t.barberId === "shop" ? owners(r) : [t.barberId]),
        ].filter((x) => x !== u.id),
        "message",
        "New Hairflix message",
        m.text.slice(0, 80),
        { threadId: t.id },
      );
      return m;
    }
    if (type === "thread.create" && p.shop === true) {
      return thread(r, u.id, "shop");
    }
    if (type === "thread.create") {
      const customerId = u.role === "customer" ? u.id : p.customerId,
        bid = u.role === "barber" ? u.id : p.barberId;
      check(
        r[key("customers", customerId)] &&
          r[key("users", bid)]?.role === "barber",
        "Choose a customer and barber.",
      );
      check(u.role !== "customer" || customerId === u.id, "Not allowed.", 403);
      return thread(r, customerId, bid);
    }
    if (type === "messages.read") {
      const t = r[key("threads", p.threadId)];
      check(
        t &&
          (u.role === "owner" || t.customerId === u.id || t.barberId === u.id),
        "Thread access denied.",
        403,
      );
      for (const m of rows(r, "messages"))
        if (m.threadId === t.id && !m.readBy.includes(u.id))
          m.readBy.push(u.id);
      for (const n of rows(r, "notifications"))
        if (n.userId === u.id && n.link.threadId === t.id) n.readAt = clock();
      return { read: true };
    }
    if (type === "notification.read") {
      const n = r[key("notifications", p.id)];
      check(n?.userId === u.id, "Notification not found.", 404);
      n.readAt = clock();
      return { read: true };
    }
    if (type === "device.register") {
      check(
        typeof p.token === "string" &&
          /^(ExponentPushToken|ExpoPushToken)\[[\w-]+\]$/.test(p.token),
        "Choose a valid Expo push token.",
      );
      const token = {
        id: sha(p.token),
        userId: u.id,
        sessionId: u.sessionId,
        token: p.token,
        at: clock(),
        active: true,
      };
      r[key("devices", token.id)] = token;
      return { registered: true };
    }
    if (type === "media.save") {
      check(
        typeof p.data === "string" &&
          /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.data) &&
          p.data.length <= 500000,
        "Upload a compressed photo under 375 KB.",
      );
      const visit = p.visitId && r[key("visits", p.visitId)];
      if (u.role === "customer")
        check(
          visit?.customerId === u.id && visit.status === "completed",
          "Choose your completed visit.",
          403,
        );
      const bid = u.role === "barber" ? u.id : visit?.barberId || p.barberId;
      check(r[key("users", bid)]?.role === "barber", "Choose a barber.");
      check(
        rows(r, "media").filter((m) => m.ownerId === u.id).length < 30,
        "Remove an old photo before uploading more.",
      );
      const m = {
        id: id(),
        ownerId: u.id,
        barberId: bid,
        visitId: visit?.id || null,
        caption: String(p.caption || "").slice(0, 200),
        data: p.data,
        visibility: u.role === "customer" ? "private" : "public",
        sharedWithBarber: !!p.sharedWithBarber,
        publicationRequested: false,
        kind: u.role !== "customer" && p.profile ? "profile" : "portfolio",
        at: clock(),
      };
      r[key("media", m.id)] = m;
      if (m.kind === "profile") r[key("users", bid)].avatarMediaId = m.id;
      return { ...m, data: undefined };
    }
    if (type === "media.share") {
      const m = r[key("media", p.id)];
      check(m?.ownerId === u.id, "Not your photo.", 403);
      m.sharedWithBarber = !!p.sharedWithBarber;
      m.publicationRequested = !!p.publicationRequested;
      m.consentAt = m.publicationRequested ? clock() : null;
      if (!m.publicationRequested) m.visibility = "private";
      if (m.publicationRequested)
        notify(
          r,
          [m.barberId],
          "portfolio",
          "Customer requested portfolio sharing",
          m.caption || "Review the photo",
          { mediaId: m.id },
        );
      return { ...m, data: undefined };
    }
    if (type === "media.publish") {
      requireStaff(u);
      const m = r[key("media", p.id)];
      check(
        m &&
          (u.role === "owner" || m.barberId === u.id) &&
          m.publicationRequested &&
          m.consentAt,
        "Publication requires customer consent.",
        403,
      );
      m.visibility = p.approved ? "public" : "private";
      m.publicationRequested = false;
      m.moderatedAt = clock();
      notify(
        r,
        [m.ownerId],
        "portfolio",
        p.approved ? "Photo approved for portfolio" : "Photo kept private",
        "Your portfolio request was reviewed.",
        { mediaId: m.id },
      );
      return { ...m, data: undefined };
    }
    if (type === "media.remove") {
      const m = r[key("media", p.id)];
      check(
        m && (m.ownerId === u.id || u.role === "owner"),
        "Not your photo.",
        403,
      );
      if (r[key("users", m.barberId)]?.avatarMediaId === m.id)
        delete r[key("users", m.barberId)].avatarMediaId;
      delete r[key("media", p.id)];
      return { removed: true };
    }
    if (type === "memory.save") {
      check(u.role === "customer", "Customer access required.", 403);
      const v = r[key("visits", p.visitId)];
      check(
        v?.customerId === u.id && v.status === "completed",
        "Choose a completed visit.",
      );
      v.customerNotes = String(p.notes || "").slice(0, 2000);
      v.shareNotesWithBarber = !!p.shared;
      return { saved: true };
    }
    if (type === "campaign.save") {
      requireOwner(u);
      check(
        !p.id ||
          !r[key("campaigns", p.id)] ||
          r[key("campaigns", p.id)].status === "draft",
        "Sent campaigns cannot be edited.",
      );
      const c = {
        id: p.id || id(),
        title: safeText(p.title, 100),
        body: safeText(p.body, 1000),
        locationId: p.locationId || "all",
        audience: ["all", "overdue", "new"].includes(p.audience)
          ? p.audience
          : "all",
        channel: ["email", "sms", "push"].includes(p.channel)
          ? p.channel
          : "email",
        status: "draft",
        at: clock(),
      };
      r[key("campaigns", c.id)] = c;
      return c;
    }
    if (type === "campaign.send") {
      requireOwner(u);
      const c = r[key("campaigns", p.id)];
      check(c?.status === "draft", "Choose an unsent campaign.");
      check(p.confirm === true, "Confirm sending this campaign.");
      check(
        capabilities()[c.channel] && c.channel !== "push",
        "Configure an email or SMS provider before sending.",
        503,
      );
      let count = 0;
      for (const customer of rows(r, "customers")) {
        const user = r[key("users", customer.userId || customer.id)],
          prefs = preferences(r, user?.id);
        if (!user?.active || !prefs.marketing || !prefs[c.channel]) continue;
        if (customer.contactOptOut?.[c.channel]) continue;
        const visits = rows(r, "visits").filter(
          (v) =>
            v.customerId === customer.id &&
            (c.locationId === "all" || v.locationId === c.locationId),
        );
        if (
          c.audience === "overdue" &&
          (visits.some((v) => v.status === "booked") ||
            !visits.some((v) => v.paidAt && v.paidAt < clock() - 21 * 86400000))
        )
          continue;
        if (
          c.audience === "new" &&
          visits.filter((v) => v.paymentStatus === "paid").length > 1
        )
          continue;
        notify(r, [user.id], "marketing", c.title, c.body, {}, true, [
          c.channel,
        ]);
        count++;
      }
      c.status = "queued";
      c.recipients = count;
      c.sentAt = clock();
      return c;
    }
    if (type === "rental.create") {
      requireOwner(u);
      const b = r[key("users", p.barberId)],
        terms = resolveSettings(r, "money", p.locationId, p.barberId);
      check(
        b?.role === "barber" &&
          terms.rentalMode === "rent" &&
          validDate(p.dueDate),
        "Choose a rental agreement and due date.",
      );
      check(
        !rows(r, "rentals").some(
          (x) =>
            x.barberId === b.id &&
            x.dueDate === p.dueDate &&
            x.locationId === p.locationId,
        ),
        "This rent invoice already exists.",
        409,
      );
      const invoice = {
        id: id(),
        barberId: b.id,
        locationId: p.locationId,
        dueDate: p.dueDate,
        amountCents: terms.rentCents,
        terms,
        status: "due",
        at: clock(),
      };
      r[key("rentals", invoice.id)] = invoice;
      notify(
        r,
        [b.id],
        "rent",
        "Chair rent invoice created",
        `Due ${p.dueDate}`,
        { rentalId: invoice.id },
      );
      return invoice;
    }
    if (type === "rental.settle") {
      requireOwner(u);
      const invoice = r[key("rentals", p.id)];
      check(invoice?.status === "due", "Choose an unpaid invoice.");
      check(
        p.amountCents === invoice.amountCents,
        "Amount must match rent due.",
      );
      invoice.status = "paid";
      invoice.paidAt = clock();
      invoice.recordedBy = u.id;
      notify(
        r,
        [invoice.barberId],
        "rent",
        "Chair rent payment recorded",
        invoice.dueDate,
        { rentalId: invoice.id },
      );
      return invoice;
    }
    if (type === "account.delete") {
      check(
        u.role === "customer",
        "Staff accounts must be deactivated by the owner.",
      );
      const record = r[key("users", u.id)];
      record.active = false;
      record.name = "Deleted customer";
      record.email = "deleted-" + u.id + "@invalid.local";
      record.phone = "";
      record.passwordHash = "";
      delete record.favoriteBarbers;
      for (const visit of rows(r, "visits"))
        if (visit.customerId === u.id) delete r[key("visit-feedback", visit.id)];
      for (const s of rows(r, "sessions"))
        if (s.userId === u.id) delete r[key("sessions", s.id)];
      for (const m of rows(r, "media"))
        if (m.ownerId === u.id) delete r[key("media", m.id)];
      const c = r[key("customers", u.id)];
      if (c) {
        c.name = "Deleted customer";
        c.phone = "";
        c.email = "";
        c.notes = "";
        c.marketingConsent = false;
      }
      audit(r, u, type, u.id, null, { deletedAt: clock() });
      return { deleted: true };
    }
    throw new PlatformError(400, "Unsupported action.");
  }
  async function scheduleRetention() {
    return transaction((r) => {
      let queued = 0;
      const hour = Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Phoenix",
          hour: "2-digit",
          hourCycle: "h23",
        }).format(new Date(clock())),
      );
      for (const c of rows(r, "customers")) {
        const u = r[key("users", c.userId || c.id)],
          prefs = preferences(r, u?.id);
        if (!u?.active || !prefs.marketing) continue;
        const visits = rows(r, "visits").filter((v) => v.customerId === c.id);
        if (
          visits.some(
            (v) => v.status === "booked" && dateTime(v.date, v.start) > clock(),
          )
        )
          continue;
        const last = visits
          .filter((v) => v.paidAt)
          .sort((a, b) => b.paidAt - a.paidAt)[0];
        if (!last) continue;
        const policy = resolveSettings(r, "retention", last.locationId);
        const quiet =
          policy.quietStart > policy.quietEnd
            ? hour >= policy.quietStart || hour < policy.quietEnd
            : hour >= policy.quietStart && hour < policy.quietEnd;
        if (!policy.enabled || quiet) continue;
        const age = (clock() - last.paidAt) / 86400000,
          stage =
            age >= policy.winbackDays
              ? "winback"
              : age >= policy.reminderDays
                ? "reminder"
                : null;
        if (!stage) continue;
        const marker = key("retention", c.id + "/" + last.id + "/" + stage);
        if (
          r[marker] ||
          rows(r, "notifications").some(
            (n) =>
              n.userId === u.id &&
              n.marketing &&
              n.at > clock() - policy.minDaysBetween * 86400000,
          )
        )
          continue;
        notify(
          r,
          [u.id],
          "marketing",
          stage === "winback"
            ? "Your chair is waiting"
            : "Ready for your next cut?",
          "Book your next Hairflix visit when you are ready.",
          {},
          true,
        );
        r[marker] = { at: clock(), customerId: c.id, visitId: last.id };
        queued++;
      }
      return { queued };
    });
  }
  return async (req) => {
    if (!req.path?.startsWith("/api/platform/")) return null;
    const origin = req.headers?.origin,
      webOrigins = [
        env.PUBLIC_ORIGIN,
        ...String(env.APP_WEB_ORIGINS || "").split(","),
      ].filter(Boolean),
      cors =
        origin && webOrigins.includes(origin)
          ? {
              "Access-Control-Allow-Origin": origin,
              Vary: "Origin",
              "Access-Control-Allow-Headers": "Authorization, Content-Type",
              "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            }
          : {};
    try {
      if (origin)
        check(
          webOrigins.includes(origin),
          "This web origin is not authorized.",
          403,
        );
      if (req.method === "OPTIONS") return response(200, {}, cors);
      if (req.path === "/api/platform/config" && req.method === "GET")
        return response(
          200,
          {
            ...capabilities(),
            mode: env.APP_MODE === "pilot" ? "pilot" : "live",
            release: env.VERCEL_GIT_COMMIT_SHA || null,
            locations: LOCATIONS,
          },
          cors,
        );
      if (req.path === "/api/platform/public-booking" && req.method === "GET") {
        const records = await bookingRecords();
        const query = req.query || {};
        const remembered = !query.date && rememberedCustomer(records, customerCookieToken(req));
        return response(200, query.date ? publicTimes(records, query) :
          publicCatalog(records, remembered?.session.verifiedPhone), cors);
      }
      check(ready(), "App storage is not configured.", 503);
      if (req.path === "/api/platform/public-booking/calendar" && req.method === "GET") {
        const booking = req.query?.booking;
        check(validBookingKey(booking), "Calendar event not found.", 404);
        const { records } = await (await repo()).read();
        const receipt = records[key("web-booking", sha(booking))]?.receipt;
        const visit = receipt && records[key("visits", receipt.id)];
        check(visit && visit.status !== "cancelled", "Calendar event not found.", 404);
        const barber = records[key("users", visit.barberId)];
        const calendar = appointmentCalendar({
          ...receipt, locationId: visit.locationId, barber: barber?.name || receipt.barber,
          date: visit.date, start: visit.start, minutes: visit.duration,
          service: visit.services.map((service) => service.name).join(", "),
        }, visit.at);
        return {
          status: 200,
          headers: {
            ...cors,
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'attachment; filename="hairflix-appointment.ics"',
            "Cache-Control": "private, no-store",
            "Referrer-Policy": "no-referrer",
          },
          body: calendar.file,
        };
      }
      let body = {};
      if (req.body?.length) {
        check(req.body.length <= 800000, "Request too large.", 413);
        try {
          body = JSON.parse(req.body.toString());
        } catch {
          throw new PlatformError(400, "Invalid JSON.");
        }
      }
      if (req.path === "/api/platform/public-booking/status" && req.method === "POST") {
        check(validBookingKey(body?.booking), "Appointment not found.", 404);
        const { records } = await (await repo()).read();
        const receipt = records[key("web-booking", sha(body.booking))]?.receipt;
        const visit = receipt && records[key("visits", receipt.id)];
        check(visit, "Appointment not found.", 404);
        return response(200, { cancelled: visit.status === "cancelled" }, cors);
      }
      if (req.path === "/api/platform/public-booking" && req.method === "POST") {
        check(body && typeof body === "object" && !Array.isArray(body), "Enter valid booking details.");
        const { receipt, cookie } = await transaction((records) =>
          savePublicBooking(records, body, req.ip, origin && customerCookieToken(req), origin && body.rememberBrowser === true));
        return response(200, receipt, cookie ? { ...cors, "Set-Cookie": cookie } : cors);
      }
      if (req.path === "/api/platform/auth/booking-account" && req.method === "POST") {
        check(validBookingKey(body?.handoff), "Sign in with your mobile number.", 401);
        const handoffKey = key("booking-handoffs", sha(body.handoff));
        const result = await transaction((records) => {
          const handoff = records[handoffKey];
          const user = handoff && records[key("users", handoff.userId)];
          check(handoff?.expiresAt > clock() && user?.active && user.role === "customer",
            "This link has expired. Sign in with your mobile number.", 401);
          delete records[handoffKey];
          if (origin && body.browserSession === true) {
            const phone = handoff.verifiedPhone || smsPhone(user.phone);
            check(phone && records[smsCustomerKey(phone)]?.userId === user.id,
              "Sign in with your mobile number.", 401);
            const browserToken = customerCookieToken(req);
            const remembered = rememberedCustomer(records, browserToken);
            if (remembered?.session.verifiedPhone === phone) {
              return { data: { user: sanitizeUser(user), expiresAt: remembered.session.expiresAt } };
            }
            return rememberCustomer(records, user, phone, browserToken);
          }
          return { data: loginSession(records, user) };
        });
        return response(200, result.data, result.cookie ? { ...cors, "Set-Cookie": result.cookie } : cors);
      }
      if (req.method === "POST" && ["/api/platform/auth/sms/start", "/api/platform/auth/sms/check"].includes(req.path)) {
        check(body && typeof body === "object" && !Array.isArray(body), "Enter your verification details.");
        const { purpose, challengeId } = body;
        const linking = purpose === "owner-link";
        const actor = linking ? (await authenticate(req)).user : undefined;
        if (linking) {
          requireOwner(actor);
          check(!actor.platformAdmin, "Shop owner access required.", 403);
        }
        if (req.path.endsWith("/start")) return response(200, await sms.start(body, req.ip, actor), cors);
        await sms.approve(body, actor);
        if (purpose === "booking") return response(200, { verified: true, challengeId }, cors);
        const outcome = await transaction((r) => {
          const verified = sms.take(r, challengeId, purpose, actor);
          if (purpose === "customer") {
            const user = verifiedCustomer(r, verified.phone);
            return origin && body.browserSession === true
              ? rememberCustomer(r, user, verified.phone, customerCookieToken(req))
              : { data: loginSession(r, user) };
          }
          if (purpose === "admin-login") {
            check(verified.phone === sms.adminPhone, "Administrator sign-in is unavailable.", 403);
            const adminId = "platform-admin-" + sha(verified.phone);
            const admin = r[key("users", adminId)] ||= {
              id: adminId, name: "Platform administrator", role: "platform-admin",
              phone: verified.phone, active: true, locations: LOCATIONS.map(({ id }) => id), at: clock(),
            };
            check(admin.active && admin.role === "platform-admin", "Administrator sign-in is unavailable.", 403);
            return { data: loginSession(r, hairflixAccess(admin)) };
          }
          check(verified.phone === sms.ownerPhone, "Owner text sign-in is unavailable.", 403);
          if (linking) {
            const owner = r[key("users", actor.id)];
            check(owner?.active && owner.role === "owner", "Owner access required.", 403);
            const previous = r[key("sms-owner", "verified")];
            check(!previous || previous.userId === owner.id, "This owner number is already linked.", 409);
            r[key("sms-owner", "verified")] = { userId: owner.id, phone: verified.phone };
            owner.phone = verified.phone;
            return { data: { verified: true } };
          }
          const binding = r[key("sms-owner", "verified")];
          const owner = binding?.phone === verified.phone && r[key("users", binding.userId)];
          check(owner?.active && owner.role === "owner", "Owner text sign-in is unavailable.", 403);
          return { data: loginSession(r, owner) };
        });
        return response(200, outcome.data, outcome.cookie ? { ...cors, "Set-Cookie": outcome.cookie } : cors);
      }
      if (req.path === "/api/platform/auth/session" && req.method === "POST") {
        const ip = sha(req.ip || "unknown");
        await transaction((r) => {
          const k = key("limits", ip),
            a = r[k];
          if (a && a.until > clock()) {
            check(a.count < 20, "Too many attempts. Wait ten minutes.", 429);
            a.count++;
          } else r[k] = { count: 1, until: clock() + 600000 };
        });
        const email = String(body.email || "")
            .trim()
            .toLowerCase(),
          password = String(body.password || "");
        check(
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
            password.length >= 12 &&
            password.length <= 128,
          "Enter your email and a password of 12–128 characters.",
        );
        let result;
        const token = randomBytes(32).toString("base64url");
        await transaction((r) => {
          let u = rows(r, "users").find((x) => x.email === email);
          if (body.mode === "register" || body.mode === "activate") {
            check(!u, "This email is already registered.", 409);
            const invite = rows(r, "invitations").find(
              (x) =>
                !x.used &&
                x.expiresAt > clock() &&
                x.email === email &&
                equal(x.tokenHash, sha(body.inviteCode || "")),
            );
            let role = "customer",
              locations = ["scottsdale"],
              rosterBarber;
            if (body.mode === "activate") {
              check(
                !(env.VERCEL_ENV === "production" && sms.adminPhone) && !rows(r, "users").some((x) => x.role === "owner") &&
                  env.APP_BOOTSTRAP_TOKEN?.length >= 32 &&
                  equal(body.activationCode || "", env.APP_BOOTSTRAP_TOKEN),
                "Owner activation is unavailable or the code is invalid.",
                403,
              );
              role = "owner";
              locations = LOCATIONS.map((x) => x.id);
            } else if (body.inviteCode) {
              check(invite, "Invitation is invalid or expired.", 403);
              role = invite.role;
              locations = invite.locations;
              if (invite.barberId) {
                rosterBarber = r[key("users", invite.barberId)];
                check(rosterBarber?.active && rosterBarber.rosterOnly,
                  "This staff invitation can no longer be used.", 409);
                locations = rosterBarber.locations;
              }
              invite.used = true;
            }
            u = {
              ...rosterBarber,
              id: rosterBarber?.id || id(),
              email,
              name: rosterBarber?.name || safeText(body.name, 80),
              role,
              locations,
              active: true,
              rosterOnly: undefined,
              passwordHash: passwordHash(password),
              at: clock(),
            };
            r[key("users", u.id)] = u;
            if (role === "barber") {
              const scope = "barber/" + u.id;
              r[key("settings", scope + "/profile")] ||= {
                id: scope + "/profile",
                scope,
                group: "profile",
                revision: 1,
                value: {
                  ...structuredClone(DEFAULTS.profile),
                  name: u.name,
                  locationIds: locations,
                },
                updatedAt: clock(),
                updatedBy: u.id,
              };
            }
            if (role === "owner" && body.mode === "activate") {
              for (const [locationId, phone, address, week] of [
                [
                  "university",
                  "+14805594539",
                  "1301 E University Dr · Unit 136, Tempe, AZ 85288",
                  [
                    [450, 1260],
                    [480, 1320],
                    [480, 1320],
                    [450, 1320],
                    [450, 1320],
                    [450, 1320],
                    [450, 1260],
                  ],
                ],
                [
                  "scottsdale",
                  "+16027851988",
                  "7349 N Vía Paseo Del Sur · Suite 520, Scottsdale, AZ 85258",
                  DEFAULTS.availability.week,
                ],
              ]) {
                for (const [group, value] of [
                  ["business", { ...DEFAULTS.business, phone, address }],
                  ["availability", { week, closedDates: [] }],
                ]) {
                  const scope = "location/" + locationId;
                  r[key("settings", scope + "/" + group)] = {
                    id: scope + "/" + group,
                    scope,
                    group,
                    value,
                    revision: 1,
                    updatedAt: clock(),
                    updatedBy: u.id,
                  };
                }
              }
            }

            if (role === "customer")
              r[key("customers", u.id)] = {
                id: u.id,
                userId: u.id,
                name: u.name,
                email,
                phone: "",
                notes: "",
                marketingConsent: false,
                at: clock(),
              };
            notify(
              r,
              [u.id],
              "account",
              "Welcome to Hairflix",
              "Your account is ready.",
            );
          } else {
            const dummy = `scrypt:${"0".repeat(32)}:${"0".repeat(128)}`;
            check(
              verifyPassword(password, u?.passwordHash || dummy) && u?.active,
              "Email or password is incorrect.",
              401,
            );
          }
          if (u.role === "owner") ensureScottsdaleRoster(r, clock());
          result = loginSession(r, u, token);
        });
        return response(200, result, cors);
      }
      if (req.path === "/api/platform/worker" && req.method === "POST") {
        check(
          env.APP_WORKER_SECRET?.length >= 32 &&
            equal(
              String(req.headers?.authorization || ""),
              "Bearer " + env.APP_WORKER_SECRET,
            ),
          "Worker access required.",
          403,
        );
        await scheduleRetention();
        return response(
          200,
          await deliverNotifications({ transaction, env, fetcher, clock }),
          cors,
        );
      }
      const { user: u, token, browserSession } = await authenticate(req);
      if (req.path === "/api/platform/delivery" && req.method === "POST") {
        requireOwner(u);
        await scheduleRetention();
        return response(
          200,
          await deliverNotifications({ transaction, env, fetcher, clock }),
          cors,
        );
      }
      if (req.path === "/api/platform/auth/logout" && req.method === "POST") {
        await transaction((r) => {
          delete r[key("sessions", sha(token))];
          for (const device of rows(r, "devices"))
            if (device.userId === u.id && device.sessionId === sha(token))
              device.active = false;
          return true;
        });
        return response(200, { signedOut: true }, browserSession
          ? { ...cors, "Set-Cookie": customerCookie("", 0) } : cors);
      }
      if (req.path === "/api/platform/state" && req.method === "GET") {
        const { records: r, revision } = await (await repo()).read();
        // Open dashboards check every few seconds; most checks find nothing new.
        if (req.query?.since === String(revision)) return response(200, { revision, unchanged: true }, cors);
        const state = {};
        for (const t of [
          "users",
          "customers",
          "settings",
          "services",
          "visits",
          "blocks",
          "threads",
          "messages",
          "notifications",
          "media",
          "ledger",
          "campaigns",
          "jobs",
          "rentals",
          "audit",
          "outbox",
          "invitations",
        ])
          state[t] = usable(r, u, t);
        state.barberProfiles = rows(r, "users")
          .filter((b) => b.active && b.role === "barber" &&
            (u.role !== "customer" || !b.rosterOnly))
          .map((b) => {
            const p = resolveSettings(r, "profile", null, b.id);
            return {
              id: b.id,
              name: b.name,
              locations: b.locations,
              bio: p.bio,
              specialty: p.specialty,
              avatarMediaId: b.avatarMediaId || null,
            };
          });
        const userPrefs = r[key("settings", "user/" + u.id + "/notifications")];
        state.notificationPreferences =
          userPrefs?.value || DEFAULTS.notifications;
        if (u.role === "customer") {
          const menu = publicCatalog(r).locations.flatMap((location) =>
            location.services.map(({ id, barberId, barberPhoto, name, minutes, cents }) =>
              ({ id, barberId, barberPhoto, name, minutes, cents, locationId: location.id })));
          const linkedProfiles = new Map(state.barberProfiles.map((profile) => [profile.id, profile]));
          state.customerBarbers = rows(r, "users").filter((b) => b.active && b.role === "barber")
            .flatMap((b) => {
              const profile = linkedProfiles.get(b.id);
              const services = menu.filter((service) => service.barberId === b.id);
              if (!profile && !services.length) return [];
              return [{
                ...profile,
                id: b.id,
                name: b.name,
                locations: b.locations,
                photo: services.find((service) => service.barberPhoto)?.barberPhoto,
                messageEnabled: !!profile,
                services,
              }];
            });
          state.favoriteBarbers = u.favoriteBarbers || [];
          state.rewardsPrograms = LOCATIONS.flatMap(({ id }) => {
            const policy = resolveSettings(r, "retention", id);
            return policy.loyaltyEnabled
              ? [{ locationId: id, visits: policy.loyaltyVisits, creditCents: policy.loyaltyRewardCents }]
              : [];
          });
        }
        return response(
          200,
          {
            user: sanitizeUser(u),
            revision,
            defaults: DEFAULTS,
            capabilities: capabilities(),
            locations: LOCATIONS,
            state,
          },
          cors,
        );
      }
      if (req.path === "/api/platform/media" && req.method === "GET") {
        const { records: r } = await (await repo()).read(),
          m = r[key("media", req.query?.id)];
        check(
          m &&
            (m.visibility === "public" ||
              m.ownerId === u.id ||
              (u.role === "owner" && m.publicationRequested) ||
              (u.role === "barber" &&
                m.barberId === u.id &&
                m.sharedWithBarber)),
          "Photo access denied.",
          403,
        );
        return response(200, { data: m.data }, cors);
      }
      if (req.path === "/api/platform/export" && req.method === "GET") {
        requireOwner(u);
        const { records: r } = await (await repo()).read();
        return response(
          200,
          { exportedAt: clock(), customers: usable(r, u, "customers") },
          cors,
        );
      }
      if (req.path === "/api/platform/action" && req.method === "POST") {
        check(
          typeof body.requestId === "string" &&
            body.requestId.length >= 8 &&
            body.requestId.length <= 100,
          "An operation ID is required.",
        );
        const operation = key("requests", u.id + "/" + body.requestId),
          digest = sha(
            JSON.stringify({ type: body.type, payload: body.payload }),
          );
        const result = await transaction(async (r) => {
          const existing = r[operation];
          if (existing) {
            check(
              existing.digest === digest,
              "Operation ID already used for another action.",
              409,
            );
            return existing.result;
          }
          const value = await action(r, { ...u, sessionId: sha(token) }, body);
          // Receipts only stop a retried tap from running twice, so old ones can go.
          for (const [receipt] of entries(r, "requests", (x) => x.at < clock() - 30 * 86400000).slice(0, 100))
            delete r[receipt];
          r[operation] = { digest, result: value, at: clock() };
          return value;
        });
        return response(200, { result }, browserSession && body.type === "account.delete"
          ? { ...cors, "Set-Cookie": customerCookie("", 0) } : cors);
      }
      return response(404, { error: "App endpoint not found." }, cors);
    } catch (e) {
      return response(
        e.status || 503,
        {
          error: e.status
            ? e.message
            : "The app service is temporarily unavailable. Try again.",
          ...(e.code === "slot_taken" ? { code: e.code } : {}),
        },
        cors,
      );
    }
  };
}
