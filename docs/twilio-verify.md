# Text verification

## Twilio setup

1. In the [Twilio Console](https://console.twilio.com/), open **Verify → Services** and create a service named **Hairflix**. Copy its Service SID, which starts with `VA`.
2. Open **Account → API keys & tokens**, then create a **Standard** API key. Copy the key SID, which starts with `SK`, and its secret. Twilio displays the secret once. Use the same Twilio account for the key and service.
3. Under the Verify service’s settings, keep Fraud Guard enabled. Use [Verify Geo Permissions](https://www.twilio.com/docs/verify/preventing-toll-fraud/verify-geo-permissions) to allow destinations Hairflix expects to text. Test with a number you control. Twilio trial accounts can send only to verified recipient numbers. A paid Twilio account is needed to verify arbitrary customers. Check [Verify pricing](https://www.twilio.com/en-us/verify/pricing) before activating production.
4. In [Hairflix on Vercel](https://vercel.com/mrmounters-projects/hairflix/settings/environment-variables), add `TWILIO_VERIFY_SERVICE_SID`, `TWILIO_API_KEY_SID`, and `TWILIO_API_KEY_SECRET` to **Production**. Mark the API key secret as Sensitive. Redeploy after all three values are saved.

Twilio Verify supplies the SMS sender for the verification codes. The booking and sign-in flows use the Verify service and key listed above. Twilio Programmable Messaging credentials and a separate sending number are used only by the optional notification worker.

## Hairflix behavior

With Verify configured, customers request a code, enter it, and then save the appointment. The website sends a code only after the customer selects the button requesting a text. The service limits requests by phone (3 per 30 minutes) and connection (12), and limits code attempts. Texts to numbers that have never finished a verification also share a limit: after 45 unfinished requests in 30 minutes each connection gets 3, and at 300 new numbers wait. New numbers outside +1 are limited to 15. Entering the code gives the place back, and returning customers and staff are not counted. The values are in `LIMITS` in `server/platform/sms-verification.mjs`; every text costs money, so raise them with care. Phone verification applies to new web bookings. Older appointments that used an unverified number stay in the staff calendar and are excluded from customer text sign-in.

Customers can return to **My appointments** and sign in with the same verified phone number. Barbers and owners can still sign in using email and password in the staff portal. The owner can also enable text sign-in by opening **Settings → Account details → Set up owner text sign-in** after password sign-in. The phone number must match the private `APP_OWNER_VERIFY_PHONE` setting. This does not grant an owner role to a public customer account.

The booking flow stays available while the three Verify settings are incomplete or have an invalid format. Once the full configuration is in place, a booking requires a verified text code.
