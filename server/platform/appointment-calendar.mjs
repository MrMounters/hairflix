import { LOCATIONS } from "../catalog.mjs";
import { dateTime } from "./settings.mjs";

const stamp = (time) => new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, "");
const escapeText = (value) => value.replace(/\\|\r\n|[\r\n;,]/g, (character) =>
  /[\r\n]/.test(character) ? "\\n" : "\\" + character,
);
function fold(line) {
  let bytes = 0;
  let output = "";
  for (const character of line) {
    const size = Buffer.byteLength(character, "utf8");
    if (bytes + size > 75) {
      output += "\r\n ";
      bytes = 1;
    }
    output += character;
    bytes += size;
  }
  return output;
}

export function appointmentCalendar(receipt, now) {
  const shop = LOCATIONS.find((item) => item.id === receipt.locationId);
  const beginning = dateTime(receipt.date, receipt.start);
  const ending = beginning + receipt.minutes * 60000;
  const title = (receipt.pilot ? "Test Hairflix" : "Hairflix") + " with " + receipt.barber;
  const address = shop.name + ", " + shop.address;
  const description = receipt.service + "\nFor changes, call " + shop.phone + ".";
  const dates = stamp(beginning) + "/" + stamp(ending);
  return {
    googleUrl: "https://calendar.google.com/calendar/render?" + new URLSearchParams({
      action: "TEMPLATE", text: title, dates, details: description, location: address,
    }),
    outlookUrl: "https://outlook.live.com/calendar/0/deeplink/compose?" + new URLSearchParams({
      rru: "addevent",
      subject: title,
      startdt: new Date(beginning).toISOString(),
      enddt: new Date(ending).toISOString(),
      body: description,
      location: address,
    }),
    file: [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hairflix//Appointments//EN", "BEGIN:VEVENT",
      "UID:" + receipt.id + "@hairflixbarbershop.com",
      "DTSTAMP:" + stamp(now),
      "DTSTART:" + stamp(beginning),
      "DTEND:" + stamp(ending),
      "SUMMARY:" + escapeText(title),
      "LOCATION:" + escapeText(address),
      "DESCRIPTION:" + escapeText(description),
      "END:VEVENT", "END:VCALENDAR",
    ].map(fold).join("\r\n") + "\r\n",
  };
}
