import { locations as shops, directions, maps } from "./data.js";

const panel = document.querySelector("#booking-panel");
const aside = document.querySelector("#booking-aside");
const progress = [...document.querySelectorAll(".booking-progress li")];
const endpoint = "/api/platform/";
const labels = ["Choose a shop", "Choose a barber and service", "Pick a time", "Your details"];
const params = new URLSearchParams(location.search);
const requestedShop = params.get("location");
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
  barberId = servicesAtShop()[0]?.barberId || catalog.locations.find((item) => item.id === id)?.barberProfiles?.[0]?.id;
  selectedServices = [];
  date = undefined;
  start = undefined;
}
function button(label, type, value, selected, detail = "", photo = "") {
  return `<button class="booking-choice" type="button" data-action="${type}" data-value="${escapeHtml(value)}"${selected === undefined ? "" : ` aria-pressed="${selected}"`}>
    ${photo ? `<img class="choice-photo" src="${escapeHtml(photo)}" alt="" width="104" height="104">` : type === "barber" ? `<span class="choice-initials" aria-hidden="true">${escapeHtml(label.split(/\s+/).map((part) => part[0]).slice(0, 2).join(""))}</span>` : ""}
    <div><strong>${escapeHtml(label)}</strong>${detail ? `<span>${escapeHtml(detail)}</span>` : ""}</div>
  </button>`;
}
function actions(next, ready = true) {
  return `<div class="booking-actions">
    ${next ? `<button type="${step === 3 ? "submit" : "button"}" class="button" ${step === 3 ? "" : 'data-action="next"'} ${ready ? "" : "disabled"}>${next}</button>` : ""}
    ${step > 0 ? '<button type="button" class="booking-back" data-action="back">Back</button>' : ""}
  </div>`;
}
function shopStep() {
  return `<div class="booking-choices" role="group" aria-label="Locations">${shops.map((item) =>
    button(item.id === "university" ? "University · Tempe" : item.label,
      "shop", item.id, item.id === shop?.id, item.address, "/assets/" + item.photo),
  ).join("")}</div>${actions("Continue", !!shop)}`;
}
function serviceStep() {
  const services = servicesAtShop();
  const barbers = new Map(services.map((item) => [item.barberId, item]));
  for (const { id, name } of catalog.locations.find((location) => location.id === shop.id)?.barberProfiles || []) {
    if (!barbers.has(id)) barbers.set(id, { barber: name });
  }
  const picker = `<div class="booking-choices barber-choices" role="group" aria-label="Barbers">${Array.from(barbers, ([id, item]) =>
    button(item.barber, "barber", id, id === barberId, "", item.barberPhoto),
  ).join("")}</div>`;
  if (!services.some((item) => item.barberId === barberId)) {
    const name = barbers.get(barberId)?.barber;
    return `${picker}<p>Call <a href="tel:${shop.tel}">${shop.phone}</a> to book ${name ? "with " + escapeHtml(name) : "an appointment"}.</p>${actions("")}`;
  }
  return `${picker}
  <h3 class="service-heading">Services</h3>
  <p class="booking-meta">Select one or more services for this visit.</p>
  <div class="booking-choices service-choices" role="group" aria-label="Services">${services.filter((item) => item.barberId === barberId).map((item) =>
    button(item.name, "service", item.id, selectedServices.some((selected) => selected.id === item.id),
      `${item.minutes} min · ${usd.format(item.totalCents / 100)}`),
  ).join("")}</div>
  ${selectedServices.length ? `<p class="selection-total"><span>${selectedServices.length} ${selectedServices.length === 1 ? "service" : "services"} · ${selection().minutes} min</span>
    <strong>${usd.format(selection().totalCents / 100)}</strong></p>` : ""}
  ${actions("Continue", selectedServices.length > 0)}`;
}
function timeStep() {
  return `<label class="booking-field" for="booking-date">Date
    <input id="booking-date" type="date" value="${date || ""}" min="${catalog.today}" max="${escapeHtml(selection().lastDate)}">
  </label>
  <p class="booking-meta">Times shown in Arizona time.</p>
  ${loading ? '<p role="status">Checking times…</p>' : ""}
  ${!loading && !!date && !times.length && !issue ? '<p>No times are open that day. Try another date.</p>' : ""}
  ${times.length ? `<div class="booking-choices time-choices" role="group" aria-label="Available times">${times.map((time) =>
    button(timeLabel(time), "time", time, start === time),
  ).join("")}</div>` : ""}
  ${actions("Continue", start !== undefined && !loading)}`;
}
function recap(item, barberPhoto) {
  const items = item.services || [{ name: item.service, minutes: item.minutes }];
  return `<div class="booking-recap">
    <p class="recap-when"><strong>${dateLabel(item.date)} at ${timeLabel(item.start)}</strong>
      <span>Arizona time · ${item.minutes} min</span>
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
        ["apple", "Apple", "Apple Calendar", receipt.calendarUrl],
        ["google", "Google", "Google Calendar", receipt.googleCalendarUrl],
        ["outlook", "Outlook", "Outlook Calendar", receipt.outlookCalendarUrl],
      ].map(([icon, label, accessibleLabel, href]) =>
        `<a href="${escapeHtml(href)}" aria-label="${accessibleLabel}">
          <img src="/assets/calendar/${icon}.svg" alt="" width="17" height="17">${label}
        </a>`,
      ).join("")}
    </div>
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
  api("", { challengeId, code, purpose }, { path: "auth/sms/check" });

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
        return `<li><strong>${dateLabel(visit.date)} at ${timeLabel(visit.start)} Arizona time</strong>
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
  const sendCode = sms && !bookingChallenge;
  const label = submitting ? "Working…" : sendCode ? "Text me a code"
    : hasCode ? "Verify & book" : "Confirm appointment";
  return `<form id="booking-form">
    ${recap({ ...selection(), date, start })}
    <label class="booking-field">Full name <input name="name" autocomplete="name" required maxlength="80" value="${escapeHtml(contact.name)}"></label>
    <label class="booking-field">Email <input name="email" type="email" autocomplete="email" required maxlength="150" value="${escapeHtml(contact.email)}"></label>
    <label class="booking-field">Mobile number <input name="phone" type="tel" autocomplete="tel" required maxlength="30"
      value="${escapeHtml(contact.phone)}" ${bookingChallenge ? "readonly" : ""}></label>
    ${hasCode ? smsCodeField : ""}
    ${sendCode ? `<p class="booking-meta">${smsNotice}</p>` : ""}
    ${bookingChallenge && sms ? '<button class="booking-back" type="button" data-action="booking-reset">Change number or request a new code</button>' : ""}
    <p class="booking-meta">We use these details to manage your visit. <a href="/privacy.html">Privacy & booking</a></p>
    ${actions(label, !submitting)}
  </form>`;
}
function render(focusHeading = false) {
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
  if (receipt) {
    panel.innerHTML = confirmation();
  } else {
    const heading = step === 1 && !servicesAtShop().length ? "Choose a barber" : labels[step];
    panel.innerHTML = `<h2 tabindex="-1">${heading}</h2><p role="alert" id="booking-error">${escapeHtml(issue)}</p>
      ${[shopStep, serviceStep, timeStep, detailsStep][step]()}`;
  }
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
  if (!date) {
    loading = false;
    render(focus);
    if (!focus) panel.querySelector("#booking-date").focus();
    return;
  }
  loading = true;
  render(focus);
  try {
    const query = new URLSearchParams({
      date, locationId: shop.id, barberId, serviceIds: JSON.stringify(selectedServices.map(({ id }) => id)),
    });
    const data = await api("?" + query);
    if (index === slotRequest) times = data.starts;
  } catch (error) {
    if (index === slotRequest) issue = error.message || "Couldn’t load times. Try another date.";
  } finally {
    if (index === slotRequest) {
      loading = false;
      if (step === 2) {
        const restoreHeading = document.activeElement === panel.querySelector("h2");
        render();
        if (restoreHeading) panel.querySelector("h2").focus({ preventScroll: true });
        else if (!focus) panel.querySelector("#booking-date").focus({ preventScroll: true });
      }
    }
  }
}
panel.addEventListener("click", async (event) => {
  const control = event.target.closest("[data-action]");
  if (!control || submitting) return;
  const { action, value } = control.dataset;
  issue = "";
  if (action === "sign-out") {
    const token = sessionStorage.getItem(accountKey);
    sessionStorage.removeItem(accountKey);
    account = undefined;
    accountChallenge = undefined;
    accountPhone = "";
    render(true);
    if (token) await api("", {}, { path: "auth/logout", token }).catch(() => {});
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
  if (action === "time") start = Number(value);
  if (action === "back" || action === "next") {
    step += action === "back" ? -1 : 1;
    if (step === 2) {
      date ||= catalog.today;
      void loadTimes(true);
    } else render(true);
    return;
  }
  render();
  [...panel.querySelectorAll("[data-action]")].find((item) =>
    item.dataset.action === action && item.dataset.value === value,
  )?.focus({ preventScroll: true });
});
panel.addEventListener("change", (event) => {
  if (event.target.id === "booking-date") {
    date = event.target.value;
    void loadTimes();
  }
});
panel.addEventListener("input", (event) => {
  if (event.target.form?.id === "booking-form" && Object.hasOwn(contact, event.target.name)) {
    contact[event.target.name] = event.target.value;
  }
});
panel.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitting || receipt || (!accountView && step !== 3) ||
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
  try {
    if (accountView) {
      if (!accountChallenge) {
        accountChallenge = await smsStart(accountPhone, "customer");
        focusCode = true;
      } else {
        const signedIn = await smsCheck(accountChallenge.challengeId, fields.code, "customer");
        account = await api("", undefined, { path: "state", token: signedIn.token });
        sessionStorage.setItem(accountKey, signedIn.token);
      }
    } else if (catalog.smsVerification && !bookingChallenge) {
      bookingChallenge = await smsStart(contact.phone, "booking");
      focusCode = true;
    } else {
      if (catalog.smsVerification && !bookingChallenge.verified) {
        await smsCheck(bookingChallenge.challengeId, fields.code, "booking");
        bookingChallenge.verified = true;
      }
      const details = {
        ...contact, locationId: shop.id, barberId, date, start,
        serviceIds: selectedServices.map(({ id }) => id), totalCents: selection().totalCents,
      };
      const signature = JSON.stringify(details);
      if (request?.signature !== signature) request = { signature, id: crypto.randomUUID() };
      receipt = await api("", {
        ...details, requestId: request.id, challengeId: bookingChallenge?.challengeId,
      });
    }
  } catch (error) {
    issue = error.message || "Couldn’t finish. Try again.";
  } finally {
    submitting = false;
    render(!!receipt || !!account);
    if (focusCode) panel.querySelector('[name="code"]')?.focus();
    if (issue) panel.querySelector("#booking-error")?.scrollIntoView({ block: "nearest" });
  }
});
try {
  catalog = await api();
  document.querySelector("#booking-account-link").hidden = accountView || !catalog.smsVerification;
  if (accountView) {
    const token = sessionStorage.getItem(accountKey);
    if (token) {
      try {
        account = await api("", undefined, { path: "state", token });
      } catch (error) {
        if (error.status === 401) sessionStorage.removeItem(accountKey);
        else issue = error.message;
      }
    }
  }
  if (!accountView && shops.some((item) => item.id === requestedShop)) {
    chooseShop(requestedShop);
    step = 1;
  }
  render();
} catch {
  panel.innerHTML = `<h2>Online booking is unavailable.</h2><p>Call <a href="tel:+14805594539">Tempe</a> or <a href="tel:+16027851988">Scottsdale</a> to ask about an appointment.</p>`;
}
