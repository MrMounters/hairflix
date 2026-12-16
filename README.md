# Hairflix

A custom mobile-first website and booking system for Hairflix Barbershop. Two verified locations in Tempe and Scottsdale, actual business/Google photographs, sourced reviews, shop-specific maps, a service menu, floating booking CTA and a first-party browser booking flow. Customers choose a shop, barber, service and time, then pay at the shop.

## Development

Use Node 24 (or Node 22 with node:sqlite support). Run `npm install`, then `npm run dev`. Open http://127.0.0.1:8092 . Run `node tests/booking.test.mjs` for the backend checks.

The Vercel static output is `dist`; root `api/index.mjs` serves `/api/*`. Frontend and backend stay in the same deployment. Customer data is never committed to this repository.

## Activation

The public flow at `/book.html` uses the same calendar and database as the staff portal. Configure durable storage, approved staff services and hours, and enable online booking for the shop. See [Public web booking](docs/public-booking.md) for local pilot and live setup.

See `server/README.md` for setup and API details. See `docs/design-audit.md` and `dist/assets/assets-sources.json` for verification and photograph/review sources.
