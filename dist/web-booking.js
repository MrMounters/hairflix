import { locations as shops, directions } from "./data.js";

const panel = document.querySelector("#booking-panel");
const aside = document.querySelector("#booking-aside");
const progress = [...document.querySelectorAll(".booking-progress li")];
const endpoint = "/api/platform/public-booking";
const labels = ["Choose a shop", "Choose a barber and service", "Pick a time", "Your details"];
const requestedShop = new URLSearchParams(location.search).get("location");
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
let catalog, shop, barberId, service, date, start, receipt;
let step = 0, loading = false, submitting = false;
let times = [], issue = "", request = null, slotRequest = 0;

async function api(query = "", body) {
  const response = await fetch(endpoint + query, {
    ...(body ? {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "Booking is temporarily unavailable."), { status: response.status });
  return data;
}
function servicesAtShop() {
  return catalog?.locations.find((item) => item.id === shop?.id)?.services || [];
}
function chooseShop(id) {
  shop = shops.find((item) => item.id === id);
  barberId = servicesAtShop()[0]?.barberId;
  service = undefined;
  date = undefined;
  start = undefined;
}
function button(label, type, value, selected, detail = "", photo = "") {
  return `<button class="booking-choice" type="button" data-action="${type}" data-value="${escapeHtml(value)}"${selected === undefined ? "" : ` aria-pressed="${selected}"`}>
    ${photo ? `<img class="choice-photo" src="${escapeHtml(photo)}" alt="" width="104" height="104">` : ""}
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
  if (!barbers.size) return `<p>Online booking is closed for this shop. Call <a href="tel:${shop.tel}">${shop.phone}</a> to ask about an appointment.</p>${actions("")}`;
  return `<div class="booking-choices barber-choices" role="group" aria-label="Barbers">${Array.from(barbers, ([id, item]) =>
    button(item.barber, "barber", id, id === barberId, "", item.barberPhoto),
  ).join("")}</div>
  <h3 class="service-heading">Services</h3>
  <div class="booking-choices service-choices" role="group" aria-label="Services">${services.filter((item) => item.barberId === barberId).map((item) =>
    button(item.name, "service", item.id, service?.id === item.id, `${item.minutes} min · ${usd.format(item.totalCents / 100)}`),
  ).join("")}</div>${actions("Continue", !!service)}`;
}
function timeStep() {
  return `<label class="booking-field" for="booking-date">Date
    <input id="booking-date" type="date" value="${date || ""}" min="${catalog.today}" max="${escapeHtml(service.lastDate)}">
  </label>
  <p class="booking-meta">Times shown in Arizona time.</p>
  ${loading ? '<p role="status">Checking times…</p>' : ""}
  ${!loading && !!date && !times.length && !issue ? '<p>No times are open that day. Try another date.</p>' : ""}
  ${times.length ? `<div class="booking-choices time-choices" role="group" aria-label="Available times">${times.map((time) =>
    button(timeLabel(time), "time", time, start === time),
  ).join("")}</div>` : ""}
  ${actions("Continue", start !== undefined && !loading)}`;
}
function recap(item) {
  return `<p class="booking-recap">
    <strong>${escapeHtml(item.name || item.service)} with ${escapeHtml(item.barber)}</strong>
    <span>${dateLabel(item.date)} at ${timeLabel(item.start)} Arizona time · ${item.minutes} min</span>
    <span>${usd.format(item.totalCents / 100)} · Pay at the shop</span>
  </p>`;
}
function detailsStep() {
  return `<form id="booking-form">
    ${recap({ ...service, date, start })}
    <label class="booking-field">Full name <input name="name" autocomplete="name" required maxlength="80" value="${escapeHtml(contact.name)}"></label>
    <label class="booking-field">Email <input name="email" type="email" autocomplete="email" required maxlength="150" value="${escapeHtml(contact.email)}"></label>
    <label class="booking-field">Phone <input name="phone" type="tel" autocomplete="tel" required maxlength="30" value="${escapeHtml(contact.phone)}"></label>
    <p class="booking-meta">We use these details to manage your visit. <a href="/privacy.html">Privacy & booking</a></p>
    ${actions(submitting ? "Saving…" : "Confirm appointment", !submitting)}
  </form>`;
}
function render(focusHeading = false) {
  for (const [index, item] of progress.entries()) {
    item.classList.toggle("completed", !!receipt || index < step);
    if (index === step && !receipt) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  }
  document.querySelector("#booking-mode").hidden = !catalog?.pilot;
  if (receipt) {
    panel.innerHTML = `<h2 tabindex="-1">${receipt.pilot ? "Test booking saved." : "You’re booked."}</h2>
      ${recap(receipt)}
      <p>Confirmation <strong>${escapeHtml(receipt.id.slice(0, 8).toUpperCase())}</strong></p>
      <p>Need to change your appointment? Call <a href="tel:${shop.tel}">${shop.phone}</a>.</p>
      <div class="booking-actions"><a class="button" href="${directions(shop)}">Get directions</a></div>`;
  } else {
    panel.innerHTML = `<h2 tabindex="-1">${labels[step]}</h2><p role="alert" id="booking-error">${escapeHtml(issue)}</p>
      ${[shopStep, serviceStep, timeStep, detailsStep][step]()}`;
  }
  aside.hidden = !shop;
  if (shop) {
    aside.innerHTML = `<img src="/assets/${shop.photo}" alt="" width="800" height="500">
      <div class="booking-aside-copy"><h2>${shop.id === "university" ? "University · Tempe" : shop.label}</h2>
      <p>${shop.address}<br>${shop.postal}</p><a href="tel:${shop.tel}">${shop.phone}</a></div>`;
  }
  if (focusHeading) panel.querySelector("h2").focus();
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
    const query = new URLSearchParams({ date, locationId: shop.id, barberId, serviceId: service.id });
    const data = await api("?" + query);
    if (index === slotRequest) times = data.starts;
  } catch (error) {
    if (index === slotRequest) issue = error.message || "Couldn’t load times. Try another date.";
  } finally {
    if (index === slotRequest) {
      loading = false;
      if (step === 2) {
        render(focus);
        if (!focus) panel.querySelector("#booking-date").focus();
      }
    }
  }
}
panel.addEventListener("click", (event) => {
  const control = event.target.closest("[data-action]");
  if (!control || submitting) return;
  const { action, value } = control.dataset;
  issue = "";
  if (action === "shop") chooseShop(value);
  if (action === "barber") {
    barberId = value;
    service = undefined;
    date = undefined;
    start = undefined;
  }
  if (action === "service") {
    service = servicesAtShop().find((item) => item.id === value);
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
  )?.focus();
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
  if (step !== 3 || submitting || receipt) return;
  Object.assign(contact, Object.fromEntries(new FormData(event.target)));
  const details = { ...contact, locationId: shop.id, barberId, serviceId: service.id, date, start, totalCents: service.totalCents };
  const signature = JSON.stringify(details);
  if (request?.signature !== signature) request = { signature, id: crypto.randomUUID() };
  submitting = true;
  issue = "";
  render();
  try {
    receipt = await api("", { ...details, requestId: request.id });
  } catch (error) {
    issue = error.message || "Couldn’t save your appointment. Try again.";
  } finally {
    submitting = false;
    render(!!receipt);
    if (issue) panel.querySelector("#booking-error").scrollIntoView({ block: "nearest" });
  }
});
try {
  catalog = await api();
  if (shops.some((item) => item.id === requestedShop)) {
    chooseShop(requestedShop);
    step = 1;
  }
  render();
} catch {
  panel.innerHTML = `<h2>Online booking is unavailable.</h2><p>Call <a href="tel:+14805594539">Tempe</a> or <a href="tel:+16027851988">Scottsdale</a> to ask about an appointment.</p>`;
}
