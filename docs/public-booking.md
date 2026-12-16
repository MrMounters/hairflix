# Hairflix web booking

Homepage booking links open `/book.html` on Hairflix. Shop links include the location so customers can go straight to the service step. Customers choose a shop, barber, service and available time, then provide their contact details. The page shows a receipt after the database commits the appointment. Customers pay at the shop.

The public flow uses `/api/platform/public-booking`. It lists only bookable services, barber names and open times. The server checks price, hours, blocks and booking conflicts again at save. Staff see the new appointment in the Hairflix calendar at `/portal/`. Guest contact details stay in the staff system without granting account access or marketing consent.

For a local trial, use SQLite and `APP_MODE=pilot`. Appointments created in this mode are marked as test bookings. Configure the barber’s approved services and hours in the portal, then enable online booking in **Booking & cancellation** for that location. Keep prepayment off while online checkout is unavailable. Until the shop has bookable services, customers see the shop’s phone number.

For live booking on Vercel, set the Redis credentials, allow the site’s web origin, enable `APP_LIVE_BOOKING=true` and use a non-pilot environment.

Scottsdale’s launch setup loads the same 10 services for Dan and Lara and uses the confirmed 9 a.m.–6 p.m. shop schedule. `APP_SCOTTSDALE_SETUP=true` applies it once. Existing matching services and location overrides are preserved. The public shop picker uses Hairflix’s business photography. Dan’s thumbnail is from the supplied Scottsdale roster recording, and Lara’s is from the prior user-supplied Hairflix photo.
