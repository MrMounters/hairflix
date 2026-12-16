import { locations as shops, directions, maps, icon } from "./data.js?v=service-icons";

const serviceIcons = [
  [/wax/i, "wax"],
  [/brow/i, "brow"],
  [/beard/i, "beard"],
  [/facial|hydra/i, "facial"],
  [/shave|line[ -]*up/i, "razor"],
  [/perm|curl/i, "curl"],
  [/colou?r|dye/i, "color"],
  [/blow[ -]*out/i, "dryer"],
  [/fade/i, "fade"],
];

const panel = document.querySelector("#booking-panel");
const aside = document.querySelector("#booking-aside");
const progress = [...document.querySelectorAll(".booking-progress li")];
const endpoint = "/api/platform/";
const labels = ["Choose a shop", "Choose a barber", "Choose services", "Choose a time", "Your details"];
const TIME_STEP = 3;
const DETAILS_STEP = 4;
const params = new URLSearchParams(location.search);
const requestedShop = params.get("location");
const requestedBarber = params.get("barber");
const requestedServices = new Set(params.getAll("service"));
const accountView = params.get("signin") === "1";
const accountKey = "hairflix-web-customer";
let bookingChallenge, account, accountChallenge;
let accountPhone = "";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const displayDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
});
const dateLabel = (date) => displayDate.format(new Date(date + "T12:00:00Z"));
const timeLabel = (time) => {
  const hour = Math.floor(time / 60);
  return `${hour % 12 || 12}:${String(time % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
};
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
);
const contact = { name: "", email: "", phone: "" };
let catalog, shop, barberId, date, start, receipt;
let selectedServices = [];
let weekStart, timePeriod;
let step = 0, loading = false, submitting = false;
let times = [], issue = "", request = null, slotRequest = 0;

async function api(query = "", body, { path = "public-booking", token } = {}) {
  const response = await fetch(endpoint + path + query, {
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "Booking is temporarily unavailable."), { status: response.status });
  return data;
}
function servicesAtShop() {
  return catalog?.locations.find((item) => item.id === shop?.id)?.services || [];
}
function selection() {
  const items = selectedServices;
  const subtotal = items.reduce((total, item) => total + item.cents, 0);
  return {
    services: items,
    barber: items[0]?.barber,
    minutes: items.reduce((total, item) => total + item.minutes, 0),
    totalCents: subtotal + Math.round(subtotal * (items[0]?.taxBps ?? 0) / 10000),
    lastDate: items[0]?.lastDate,
  };
}
function chooseShop(id) {
  shop = shops.find((item) => item.id === id);
  barberId = undefined;
  selectedServices = [];
  date = undefined;
  start = undefined;
}
function button(label, type, value, selected, detail = "", { photo, serviceIcon } = {}) {
  return `<button class="booking-choice" type="button" data-action="${type}" data-value="${escapeHtml(value)}"${selected === undefined ? "" : ` aria-pressed="${selected}"`}>
    ${photo ? `<img class="choice-photo" src="${escapeHtml(photo)}" alt="" width="104" height="104">` : type === "barber" ? `<span class="choice-initials" aria-hidden="true">${escapeHtml(label.split(/\s+/).map((part) => part[0]).slice(0, 2).join(""))}</span>` : ""}
    ${serviceIcon ? icon(serviceIcon, "icon choice-service-icon") : ""}
    <div><strong>${escapeHtml(label)}</strong>${detail ? `<span>${escapeHtml(detail)}</span>` : ""}</div>
  </button>`;
}
function actions(next, ready = true) {
  return `<div class="booking-actions">
    ${next ? `<button type="${step === DETAILS_STEP ? "submit" : "button"}" class="button" ${step === DETAILS_STEP ? "" : 'data-action="next"'} ${ready ? "" : "disabled"}>${next}</button>` : ""}
    ${step > 0 ? '<button type="button" class="booking-back" data-action="back">Back</button>' : ""}
  </div>`;
}
function shopStep() {
  return `<div class="booking-choices" role="group" aria-label="Locations">${shops.map((item) =>
    button(item.id === "university" ? "University · Tempe" : item.label,
      "shop", item.id, item.id === shop?.id, item.address, { photo: "/assets/" + item.photo }),
  ).join("")}</div>${actions("Continue", !!shop)}`;
}
function barberStep() {
  const services = new Map(servicesAtShop().map((item) => [item.barberId, item]));
  const profiles = catalog.locations.find((location) => location.id === shop.id)?.barberProfiles || [];
  const barbers = new Map(profiles.map(({ id, name }) => [id, { name, photo: services.get(id)?.barberPhoto }]));
  for (const [id, service] of services) {
    if (!barbers.has(id)) barbers.set(id, { name: service.barber, photo: service.barberPhoto });
  }
  const available = services.has(barberId);
  return `<div class="booking-choices barber-choices" role="group" aria-label="Barbers">${Array.from(barbers, ([id, item]) =>
    button(item.name, "barber", id, id === barberId, "", { photo: item.photo }),
  ).join("")}</div>
  ${!barbers.size ? "<p>Online booking is unavailable for this shop.</p>" :
    barberId && !available ? "<p>No online services are available for this barber. Choose another barber.</p>" : ""}
  ${actions("Continue", available)}`;
}
function serviceStep() {
  const summary = selection();
  return `<p class="booking-meta">Select one or more services for this visit.</p>
  <div class="booking-choices service-choices" role="group" aria-label="Services">${servicesAtShop()
    .filter((item) => item.barberId === barberId).map((item) =>
      button(item.name, "service", item.id, selectedServices.some((selected) => selected.id === item.id),
        `${item.minutes} min · ${usd.format(item.totalCents / 100)}`,
        { serviceIcon: serviceIcons.find(([pattern]) => pattern.test(item.name))?.[1] || "scissors" }),
    ).join("")}</div>
  ${selectedServices.length ? `<p class="selection-total"><span>${selectedServices.length} ${selectedServices.length === 1 ? "service" : "services"} · ${summary.minutes} min</span>
    <strong>${usd.format(summary.totalCents / 100)}</strong></p>` : ""}
  ${actions("Continue", selectedServices.length > 0)}`;
}
const offsetDate = (value, days) => new Date(Date.parse(value + "T12:00:00Z") + days * 86400000).toISOString().slice(0, 10);
const weekdays = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
const periodOf = (minutes) => minutes < 720 ? "Morning" : minutes < 1020 ? "Afternoon" : "Evening";
function timeStep() {
  const maxDate = selection().lastDate;
  const week = Array.from({ length: 7 }, (_, index) => offsetDate(weekStart, index))
    .filter((day) => day <= maxDate);
  const prior = offsetDate(weekStart, -7);
  const next = offsetDate(weekStart, 7);
  const periods = [...new Set(times.map(periodOf))];
  const visible = periods.length > 1 ? times.filter((time) => periodOf(time) === timePeriod) : times;
  return `<div class="date-control">
    <button type="button" class="week-arrow previous" aria-label="Previous week" data-action="week" data-value="${prior < catalog.today ? catalog.today : prior}" ${weekStart <= catalog.today ? "disabled" : ""}></button>
    <div class="date-strip" role="group" aria-label="Appointment date">${week.map((day) =>
      `<button type="button" data-action="date" data-value="${day}" aria-pressed="${day === date}" aria-label="${dateLabel(day)}">
        <span>${weekdays.format(new Date(day + "T12:00:00Z"))}</span><strong>${Number(day.slice(-2))}</strong>
      </button>`,
    ).join("")}</div>
    <button type="button" class="week-arrow" aria-label="Next week" data-action="week" data-value="${next}" ${next > maxDate ? "disabled" : ""}></button>
  </div>
  <div class="timing-heading"><h3>${dateLabel(date)}</h3></div>
  ${loading ? '<p role="status">Checking times…</p>' : ""}
  ${!loading && !times.length && !issue ? '<p>No times are open that day. Try another date.</p>' : ""}
  ${periods.length > 1 ? `<div class="time-period" role="group" aria-label="Time of day">${periods.map((period) =>
    `<button type="button" data-action="period" data-value="${period}" aria-pressed="${period === timePeriod}">${period}</button>`,
  ).join("")}</div>` : ""}
  ${visible.length ? `<div class="booking-choices time-choices" role="group" aria-label="Available times">${visible.map((time) =>
    button(timeLabel(time), "time", time, start === time),
  ).join("")}</div>` : ""}
  ${actions("Continue", start !== undefined && !loading)}`;
}
function recap(item, barberPhoto) {
  const items = item.services || [{ name: item.service, minutes: item.minutes }];
  return `<div class="booking-recap">
    <p class="recap-when"><strong>${dateLabel(item.date)} at ${timeLabel(item.start)}</strong>
      <span>${item.minutes} min</span>
      <span class="recap-barber">${barberPhoto
        ? `<img src="${escapeHtml(barberPhoto)}" alt="" width="20" height="20">` : ""}With ${escapeHtml(item.barber)}</span>
    </p>
    <ul class="recap-services" aria-label="Booked services">${items.map((service) =>
      `<li><span>${escapeHtml(service.name)}</span><span>${service.minutes} min</span></li>`,
    ).join("")}</ul>
    <p class="recap-total"><span>Pay at the shop</span><strong>${usd.format(item.totalCents / 100)}</strong></p>
  </div>`;
}
function confirmation() {
  if (receipt.cancelled) return `<div class="confirmation-header">
    <h2 tabindex="-1">Appointment cancelled</h2>
    <p>This time is no longer reserved.</p>
    <a class="button" href="/book.html">Book a new appointment</a>
  </div>`;
  const sparks = [
    [-64, -24, -75], [-42, -55, -40], [-12, -65, 12], [29, -61, 35],
    [58, -42, 74], [69, -8, 96], [56, 28, 142], [-60, 22, -115],
  ];
  return `<div class="confirmation-header">
    <div class="confirmation-medal" aria-hidden="true">
      <div class="confirmation-check"></div>
      ${sparks.map(([x, y, rotation], index) =>
        `<i style="--x:${x}px;--y:${y}px;--twist:${rotation}deg;--delay:${20 * (index % 4)}ms"></i>`,
      ).join("")}
    </div>
    <h2 tabindex="-1">${receipt.pilot ? "Test booking saved." : "You’re booked."}</h2>
  </div>
  ${recap(receipt, receipt.barberPhoto || selectedServices[0]?.barberPhoto)}
  <div class="calendar-actions">
    <h3 id="calendar-actions-label">Add to calendar</h3>
    <div class="calendar-options" role="group" aria-labelledby="calendar-actions-label">
      ${[
        ["apple", "Apple", "Apple Calendar"],
        ["google", "Google", "Google Calendar"],
        ["outlook", "Outlook", "Outlook Calendar"],
      ].map(([icon, label, accessibleLabel]) =>
        `<button type="button" data-action="calendar" data-value="${icon}" aria-label="${accessibleLabel}">
          <img src="/assets/calendar/${icon}.svg" alt="" width="17" height="17">${label}
        </button>`,
      ).join("")}
    </div>
  </div>
  <div class="confirmation-account">
    <div><h3>Hairflix Rewards</h3><p>See past visits and track available shop credit in your account.</p></div>
    <a class="button" href="/account/" data-action="customer-app">${receipt.accountReady ? "Take me to my new account" : "Open my Hairflix account"}</a>
  </div>
  <p class="confirmation-contact booking-meta">Need to make a change? Call <a href="tel:${shop.tel}">${shop.phone}</a>.</p>`;
}
const smsNotice = "Hairflix will text you a one-time code. Message and data rates may apply.";
const smsCodeField = `<label class="booking-field">Text code
  <input name="code" type="text" inputmode="numeric" autocomplete="one-time-code"
    pattern="[0-9]{4,10}" maxlength="10" required>
</label>`;
const smsStart = (phone, purpose) =>
  api("", { phone, purpose, consent: true }, { path: "auth/sms/start" });
const smsCheck = (challengeId, code, purpose) =>
  api("", { challengeId, code, purpose, browserSession: purpose === "customer" }, { path: "auth/sms/check" });

function usesRememberedMobile() {
  if (!catalog.rememberedMobile || !/^[+\d(). -]+$/.test(contact.phone)) return false;
  const digits = contact.phone.replace(/\D/g, "");
  if (contact.phone.trim().startsWith("+")) return "+" + digits === catalog.rememberedMobile;
  if (digits.length === 10) return "+1" + digits === catalog.rememberedMobile;
  return /^1\d{10}$/.test(digits) && "+" + digits === catalog.rememberedMobile;
}

function startStep() {
  panel.querySelector("h2").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });
}
function renderAccount(focus = false) {
  if (account) {
    const { visits } = account.state;
    panel.innerHTML = `<h2 tabindex="-1">Your appointments</h2>
      ${visits.length ? `<ul class="saved-visits">${[...visits].sort((a, b) =>
        b.date.localeCompare(a.date) || b.start - a.start,
      ).map((visit) => {
        const location = shops.find((item) => item.id === visit.locationId);
        return `<li><strong>${dateLabel(visit.date)} at ${timeLabel(visit.start)}</strong>
          <span>${escapeHtml(location?.label)} · ${escapeHtml(visit.status.replace(/_/g, " "))}</span>
          <span>${visit.services.map((service) => escapeHtml(service.name)).join(", ")}</span></li>`;
      }).join("")}</ul>` : "<p>Appointments verified with this number will appear here.</p>"}
      <div class="booking-actions"><a class="button" href="/book.html">Book a cut</a>
      <button type="button" class="booking-back" data-action="sign-out">Sign out</button></div>`;
  } else if (!catalog.smsVerification) {
    panel.innerHTML = '<h2 tabindex="-1">Text sign-in is unavailable</h2><p><a href="/book.html">Back to booking</a></p>';
  } else {
    panel.innerHTML = `<h2 tabindex="-1">Sign in with your phone</h2>
      <p role="alert" id="booking-error">${escapeHtml(issue)}</p>
      <form id="account-form">
        <label class="booking-field">Mobile number <input name="phone" type="tel" autocomplete="tel" required maxlength="30"
          value="${escapeHtml(accountPhone)}" ${accountChallenge ? "readonly" : ""}></label>
        ${accountChallenge ? smsCodeField : ""}
        <p class="booking-meta">${accountChallenge ? "Enter the code from your text." : smsNotice}</p>
        <div class="booking-actions"><button type="submit" class="button" ${submitting ? "disabled" : ""}>
          ${submitting ? "Working…" : accountChallenge ? "Sign in" : "Text me a code"}</button>
          ${accountChallenge ? '<button type="button" class="booking-back" data-action="account-reset">Use a different number or request a new code</button>' : ""}
        </div>
      </form>`;
  }
  if (focus) startStep();
}
function detailsStep() {
  if (catalog.smsRequired && !catalog.smsVerification) {
    return `<p>Text verification is temporarily unavailable. Call <a href="tel:${shop.tel}">${shop.phone}</a> to book.</p>${actions("")}`;
  }
  const sms = catalog.smsVerification;
  const hasCode = sms && bookingChallenge && !bookingChallenge.verified;
  const sendCode = sms && !bookingChallenge && !usesRememberedMobile();
  const label = submitting ? "Working…" : sendCode ? "Text me a code"
    : hasCode ? "Verify & book" : "Confirm appointment";
  return `<form id="booking-form">
    ${recap({ ...selection(), date, start })}
    <label class="booking-field">Full name <input name="name" autocomplete="name" required maxlength="80" value="${escapeHtml(contact.name)}"></label>
    <label class="booking-field">Email <input name="email" type="email" autocomplete="email" required maxlength="150" value="${escapeHtml(contact.email)}"></label>
    <label class="booking-field">Mobile number <input name="phone" type="tel" autocomplete="tel" required maxlength="30"
      value="${escapeHtml(contact.phone)}" ${bookingChallenge ? "readonly" : ""}></label>
    ${hasCode ? smsCodeField : ""}
    ${sms && !bookingChallenge ? `<p class="booking-meta" data-booking-sms ${sendCode ? "" : "hidden"}>${smsNotice}</p>` : ""}
    ${bookingChallenge && sms ? '<button class="booking-back" type="button" data-action="booking-reset">Change number or request a new code</button>' : ""}
    <p class="booking-meta">We use these details to manage your visit. <a href="/privacy.html">Privacy & booking</a></p>
    ${actions(label, !submitting)}
  </form>`;
}
function render(focusHeading = false) {
  if (accountView || receipt || step === DETAILS_STEP) panel.setAttribute("data-clarity-mask", "true");
  if (accountView) {
    progress[0].parentElement.hidden = true;
    renderAccount(focusHeading);
    return;
  }
  for (const [index, item] of progress.entries()) {
    item.classList.toggle("completed", !!receipt || index < step);
    if (index === step && !receipt) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  }
  document.querySelector("#booking-mode").hidden = !catalog?.pilot;
  panel.classList.toggle("booking-confirmed", !!receipt);
  panel.classList.toggle("booking-time", !receipt && step === TIME_STEP);
  if (receipt) {
    panel.innerHTML = confirmation();
  } else {
    const heading = labels[step];
    panel.innerHTML = `<h2 tabindex="-1">${heading}</h2><p role="alert" id="booking-error">${escapeHtml(issue)}</p>
      ${[shopStep, barberStep, serviceStep, timeStep, detailsStep][step]()}`;
  }
  if (!receipt && step !== DETAILS_STEP) panel.removeAttribute("data-clarity-mask");
  aside.hidden = !shop;
  if (shop) {
    const shopName = shop.id === "university" ? "University · Tempe" : shop.label;
    const map = `${maps(shop)}&z=16&output=embed`;
    const appleDirections = "https://maps.apple.com/?" + new URLSearchParams({
      daddr: `${shop.address.replace(" · ", ", ")}, ${shop.postal}`, dirflg: "d",
    });
    aside.innerHTML = `${receipt
      ? `<iframe class="booking-map" title="Google Map of Hairflix ${shopName}" src="${escapeHtml(map)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>`
      : `<img src="/assets/${shop.photo}" alt="" width="800" height="500">`}
      <div class="booking-aside-copy"><h2>${shopName}</h2>
      <p>${shop.address}<br>${shop.postal}</p>
      ${receipt ? `<div class="booking-directions" aria-label="Get directions">
        <a href="${escapeHtml(directions(shop))}" aria-label="Google Maps directions"><span><img src="/assets/calendar/google-maps.svg" alt="" width="15" height="15"></span>Google Maps</a>
        <a href="${escapeHtml(appleDirections)}" aria-label="Apple Maps directions"><span><img src="/assets/calendar/apple.svg" alt="" width="15" height="15"></span>Apple Maps</a>
      </div>` : `<a href="tel:${shop.tel}">${shop.phone}</a>`}</div>`;
  }
  if (focusHeading) startStep();
}
async function loadTimes(focus = false) {
  const index = ++slotRequest;
  times = [];
  start = undefined;
  issue = "";
  date ||= catalog.today;
  weekStart ||= date;
  loading = true;
  render(focus);
  try {
    const query = new URLSearchParams({
      date, locationId: shop.id, barberId, serviceIds: JSON.stringify(selectedServices.map(({ id }) => id)),
    });
    const data = await api("?" + query);
    if (index === slotRequest) {
      times = data.starts;
      timePeriod = periodOf(times[0]);
    }
  } catch (error) {
    if (index === slotRequest) issue = error.message || "Couldn’t load times. Try another date.";
  } finally {
    if (index === slotRequest) {
      loading = false;
      if (step === TIME_STEP) {
        const focused = document.activeElement;
        const hadHeading = focused === panel.querySelector("h2");
        const focusedAction = focused?.dataset?.action;
        render();
        if (hadHeading) panel.querySelector("h2").focus({ preventScroll: true });
        else if (focusedAction === "date" || focusedAction === "week")
          panel.querySelector('[data-action="date"][aria-pressed="true"]')?.focus({ preventScroll: true });
      }
    }
  }
}
async function refreshConfirmation() {
  if (!receipt || receipt.cancelled || !request?.id) return;
  const { cancelled } = await api("", { booking: request.id }, { path: "public-booking/status" }).catch(() => ({}));
  if (cancelled && !receipt.cancelled) {
    receipt.cancelled = true;
    render();
  }
}
window.addEventListener("pageshow", refreshConfirmation);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshConfirmation();
});
panel.addEventListener("click", async (event) => {
  const control = event.target.closest("[data-action]");
  if (!control || submitting) return;
  const { action, value } = control.dataset;
  issue = "";
  if (action === "calendar" && receipt) {
    // Keep the appointment's calendar URLs out of analytics link events.
    const url = { apple: receipt.calendarUrl, google: receipt.googleCalendarUrl, outlook: receipt.outlookCalendarUrl }[value];
    if (url) window.location.assign(url);
    return;
  }
  if (action === "customer-app") {
    if (receipt?.accountReady && request?.handoff) {
      try {
        sessionStorage.setItem("hairflix.booking-account", request.handoff);
        request.handoff = undefined;
      } catch {
        // The account page still supports text sign-in when browser storage is unavailable.
      }
    }
    return;
  }
  if (action === "sign-out") {
    const token = sessionStorage.getItem(accountKey);
    sessionStorage.removeItem(accountKey);
    account = undefined;
    accountChallenge = undefined;
    accountPhone = "";
    render(true);
    await api("", {}, { path: "auth/logout", token }).catch(() => {});
    return;
  }
  if (action === "account-reset") {
    accountChallenge = undefined;
    render();
    panel.querySelector('[name="phone"]').focus();
    return;
  }
  if (action === "booking-reset") {
    bookingChallenge = undefined;
    render();
    panel.querySelector('[name="phone"]').focus();
    return;
  }
  if (action === "shop") chooseShop(value);
  if (action === "barber") {
    barberId = value;
    selectedServices = [];
    date = undefined;
    start = undefined;
  }
  if (action === "service") {
    if (selectedServices.some((item) => item.id === value)) {
      selectedServices = selectedServices.filter((item) => item.id !== value);
    } else if (selectedServices.length < 10) {
      selectedServices = [...selectedServices, servicesAtShop().find((item) => item.id === value)];
    } else {
      issue = "Choose up to 10 services for one appointment.";
    }
    date = undefined;
    start = undefined;
  }
  if (action === "date" || action === "week") {
    date = value;
    if (action === "week") weekStart = value;
    void loadTimes();
    panel.querySelector('[data-action="date"][aria-pressed="true"]')?.focus({ preventScroll: true });
    return;
  }
  if (action === "period") {
    if (value !== timePeriod) start = undefined;
    timePeriod = value;
  }
  if (action === "time") start = Number(value);
  if (action === "back" || action === "next") {
    step += action === "back" ? -1 : 1;
    if (step === TIME_STEP && start === undefined) {
      if (date === undefined) weekStart = undefined;
      void loadTimes(true);
    } else render(true);
    return;
  }
  render();
  [...panel.querySelectorAll("[data-action]")].find((item) =>
    item.dataset.action === action && item.dataset.value === value,
  )?.focus({ preventScroll: true });
});
panel.addEventListener("input", (event) => {
  if (event.target.form?.id === "booking-form" && Object.hasOwn(contact, event.target.name)) {
    contact[event.target.name] = event.target.value;
    const notice = panel.querySelector("[data-booking-sms]");
    if (event.target.name === "phone" && notice && !submitting) {
      notice.hidden = usesRememberedMobile();
      panel.querySelector('button[type="submit"]').textContent = notice.hidden ? "Confirm appointment" : "Text me a code";
    }
  }
});
panel.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting || receipt || (!accountView && step !== DETAILS_STEP) ||
    !["account-form", "booking-form"].includes(event.target.id)) return;
  const fields = Object.fromEntries(new FormData(event.target));
  issue = "";
  submitting = true;
  if (accountView) accountPhone = fields.phone;
  else {
    contact.name = fields.name;
    contact.email = fields.email;
    contact.phone = fields.phone;
  }
  render();
  let focusCode = false;
  const remembered = !accountView && usesRememberedMobile();
  try {
    if (accountView) {
      if (!accountChallenge) {
        accountChallenge = await smsStart(accountPhone, "customer");
        focusCode = true;
      } else {
        await smsCheck(accountChallenge.challengeId, fields.code, "customer");
        sessionStorage.removeItem(accountKey);
        account = await api("", undefined, { path: "state" });
      }
    } else if (catalog.smsVerification && !bookingChallenge && !remembered) {
      bookingChallenge = await smsStart(contact.phone, "booking");
      focusCode = true;
    } else {
      if (catalog.smsVerification && bookingChallenge && !bookingChallenge.verified) {
        await smsCheck(bookingChallenge.challengeId, fields.code, "booking");
        bookingChallenge.verified = true;
      }
      const details = {
        ...contact, locationId: shop.id, barberId, date, start,
        serviceIds: selectedServices.map(({ id }) => id), totalCents: selection().totalCents,
      };
      const signature = JSON.stringify(details);
      if (request?.signature !== signature) request = { signature, id: crypto.randomUUID(), handoff: crypto.randomUUID() };
      receipt = await api("", {
        ...details, requestId: request.id, challengeId: bookingChallenge?.challengeId,
        accountHandoff: request.handoff, rememberBrowser: true,
      });
    }
  } catch (error) {
    issue = error.message || "Couldn’t finish. Try again.";
    if (remembered && error.status === 403) delete catalog.rememberedMobile;
  } finally {
    submitting = false;
    render(!!receipt || !!account);
    if (focusCode) panel.querySelector('[name="code"]')?.focus();
    if (issue) panel.querySelector("#booking-error")?.scrollIntoView({ block: "nearest" });
  }
});
try {
  catalog = await api();
  contact.phone = catalog.rememberedMobile || "";
  document.querySelector("#booking-account-link").hidden = accountView || !catalog.smsVerification;
  if (accountView) {
    const token = catalog.rememberedMobile ? undefined : sessionStorage.getItem(accountKey);
    try {
      account = await api("", undefined, { path: "state", token });
      if (!token) sessionStorage.removeItem(accountKey);
    } catch (error) {
      if (error.status === 401) sessionStorage.removeItem(accountKey);
      else issue = error.message;
    }
  }
  if (!accountView && shops.some((item) => item.id === requestedShop)) {
    chooseShop(requestedShop);
    step = 1;
    const menu = servicesAtShop().filter((item) => item.barberId === requestedBarber);
    if (menu.length) {
      barberId = requestedBarber;
      selectedServices = menu.filter((item) => requestedServices.has(item.id)).slice(0, 10);
      step = 2;
    }
  }
  render();
} catch {
  panel.innerHTML = `<h2>Online booking is unavailable.</h2><p>Call <a href="tel:+14805594539">Tempe</a> or <a href="tel:+16027851988">Scottsdale</a> to ask about an appointment.</p>`;
}
