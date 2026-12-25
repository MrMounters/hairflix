import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SERVICES } from "../server/catalog.mjs";

const page = (name) => readFileSync(new URL("../dist/" + name, import.meta.url), "utf8");
const slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

test("each homepage service opens booking with that service on the Tempe menu", () => {
  const links = [...page("index.html").matchAll(/service-tile" href="\/book\.html\?location=university&amp;service=([\w-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(links.sort(), SERVICES.map((service) => slug(service.name)).sort());
});

test("search engines are given hairflixbarbershop.com as the main address", () => {
  for (const name of ["index.html", "book.html", "privacy.html", "robots.txt", "sitemap.xml"]) {
    assert.ok(!page(name).includes("vercel.app"), name);
    assert.ok(page(name).includes("https://www.hairflixbarbershop.com/"), name);
  }
});
