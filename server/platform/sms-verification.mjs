import { createHash, randomUUID } from "node:crypto";
import { check, entries, key, PlatformError } from "./settings.mjs";

const digest = (value) => createHash("sha256").update(String(value)).digest("hex");
const lifetime = 10 * 60 * 1000;
const rateWindow = 30 * 60 * 1000;
// Texts to numbers that have never finished a verification share these limits. Finishing
// one gives its place back, so real customers don't use them up and only abandoned
// requests count. Past "busy", each connection gets fewer texts instead of everyone
// being turned away; "newNumbers" is the final ceiling on cost.
const LIMITS = {
  phone: 3, connection: 12, busy: 45, busyConnection: 3, newNumbers: 300, foreignNumbers: 15,
};
const tooMany = "Too many texts requested. Try again in 30 minutes.";
// One home or phone usually controls a whole IPv6 /64, so count it as one connection.
function connectionOf(ip) {
  const address = String(ip || "unknown").toLowerCase();
  if (!address.includes(":") || address.includes(".")) return address.replace(/^::ffff:/, "");
  const [head, tail = ""] = address.split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups = [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}
export const smsChallengeKey = (id) => key("sms-challenges", id);
export const smsCustomerKey = (phone) => key("sms-customers", digest(phone));

export function smsPhone(input) {
  if (typeof input !== "string" || input.length > 32 || !/^[+\d(). -]+$/.test(input))
    return null;
  const digits = input.replace(/\D/g, "");
  if (input.trim().startsWith("+"))
    return /^[1-9]\d{9,14}$/.test(digits) ? "+" + digits : null;
  if (/^\d{10}$/.test(digits)) return "+1" + digits;
  return /^1\d{10}$/.test(digits) ? "+" + digits : null;
}

export function createSmsVerification({ env, transaction, fetcher, clock }) {
  const service = env.TWILIO_VERIFY_SERVICE_SID?.trim();
  const apiKey = env.TWILIO_API_KEY_SID?.trim();
  const secret = env.TWILIO_API_KEY_SECRET?.trim();
  const enabled = /^VA[\da-f]{32}$/i.test(service || "") &&
    /^SK[\da-f]{32}$/i.test(apiKey || "") && !!secret;
  const adminPhone = smsPhone(env.APP_PLATFORM_ADMIN_PHONE);
  const configuredOwnerPhone = smsPhone(env.APP_OWNER_VERIFY_PHONE);
  const ownerPhone = configuredOwnerPhone !== adminPhone ? configuredOwnerPhone : null;

  async function verifyRequest(path, fields) {
    try {
      const res = await fetcher(`https://verify.twilio.com/v2/Services/${service}/${path}`, {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(apiKey + ":" + secret).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(10000),
      });
      if (path === "VerificationCheck" && (res.status === 400 || res.status === 404)) return null;
      if (res.status === 429) throw new PlatformError(429, "Too many attempts. Wait before requesting another code.");
      if (!res.ok) throw new PlatformError(503, "Text verification is temporarily unavailable.");
      return await res.json();
    } catch (error) {
      if (error instanceof PlatformError) throw error;
      throw new PlatformError(503, "Text verification is temporarily unavailable.");
    }
  }

  async function start({ phone, purpose, consent }, ip, actor) {
    check(enabled, "Text verification is temporarily unavailable.", 503);
    check(["booking", "customer", "owner-login", "owner-link", "admin-login"].includes(purpose), "Choose a verification method.");
    check(consent === true, "Choose to receive a verification text first.");
    const to = smsPhone(phone);
    check(to, "Enter a valid mobile number.");
    const at = clock();
    const challenge = { id: randomUUID(), phone: to, purpose, actorId: actor?.id,
      expiresAt: at + lifetime, attempts: 0, state: "sending" };
    await transaction((records) => {
      if (purpose === "admin-login") {
        check(to === adminPhone, "This number is not configured for administrator sign-in.", 403);
      }
      if (purpose === "owner-link") {
        check(actor?.role === "owner" && actor.active && to === ownerPhone, "Enter the configured owner mobile number.", 403);
      }
      if (purpose === "owner-login") {
        const binding = records[key("sms-owner", "verified")];
        const owner = binding && records[key("users", binding.userId)];
        check(binding?.phone === to && to === ownerPhone && owner?.active && owner.role === "owner",
          "Use your staff password to sign in and verify the owner number first.", 403);
      }
      for (const type of ["sms-rate", "sms-challenges"])
        for (const [record, value] of entries(records, type))
          if (value.expiresAt <= at) delete records[record];
      const rateFor = (subject) => {
        const rateKey = key("sms-rate", digest(subject));
        return [rateKey, records[rateKey] || { count: 0, expiresAt: at + rateWindow }];
      };
      const staff = ["admin-login", "owner-login", "owner-link"].includes(purpose);
      const newNumber = !staff && !records[smsCustomerKey(to)];
      const busy = newNumber && rateFor("new-numbers")[1].count >= LIMITS.busy;
      const uses = [
        ["phone/" + to, LIMITS.phone, 60000],
        ["ip/" + connectionOf(ip), busy ? LIMITS.busyConnection : LIMITS.connection, 0],
        ...(newNumber ? [["new-numbers", LIMITS.newNumbers, 0]] : []),
        ...(newNumber && !to.startsWith("+1") ? [["foreign-numbers", LIMITS.foreignNumbers, 0]] : []),
      ].map(([subject, max, cooldown]) => {
        const [rateKey, rate] = rateFor(subject);
        check(rate.count < max, tooMany, 429);
        check(!rate.lastAt || at - rate.lastAt >= cooldown, "Wait one minute before requesting another text.", 429);
        return [rateKey, rate];
      });
      for (const [rateKey, rate] of uses)
        records[rateKey] = { ...rate, count: rate.count + 1, lastAt: at };
      // The shared limits this text used, returned once the code is confirmed.
      challenge.counted = uses.slice(2).map(([rateKey, { expiresAt }]) => ({ rateKey, expiresAt }));
      records[smsChallengeKey(challenge.id)] = challenge;
    });
    const result = await verifyRequest("Verifications", { To: to, Channel: "sms" });
    check(result.status === "pending" && /^VE[\da-f]{32}$/i.test(result.sid || ""),
      "Twilio could not send a verification text.", 503);
    await transaction((records) => {
      const pending = records[smsChallengeKey(challenge.id)];
      check(pending, "Request a new code.");
      pending.state = "pending";
      pending.providerSid = result.sid;
    });
    return { challengeId: challenge.id };
  }

  async function approve({ challengeId, code, purpose }, actor) {
    check(enabled, "Text verification is temporarily unavailable.", 503);
    check(typeof challengeId === "string" && /^[\da-f-]{36}$/i.test(challengeId) &&
      typeof code === "string" && /^\d{4,10}$/.test(code), "Enter the code from your text.");
    const challenge = await transaction((records) => {
      const item = records[smsChallengeKey(challengeId)];
      check(item?.expiresAt > clock() && item.purpose === purpose && item.actorId === actor?.id,
        "This code has expired. Request a new text.", 409);
      if (item.state === "approved") return item;
      check(item.state === "pending" && !(item.checkingUntil > clock()), "Wait for the current verification to finish or request a new text.", 409);
      check(item.attempts < 5, "Too many incorrect codes. Request a new text.", 429);
      item.attempts++;
      item.checkingUntil = clock() + 15000;
      return item;
    });
    if (challenge.state === "approved") return;
    let result;
    try {
      result = await verifyRequest("VerificationCheck", { VerificationSid: challenge.providerSid, Code: code });
    } finally {
      await transaction((records) => {
        const item = records[smsChallengeKey(challengeId)];
        if (!item || item.checkingUntil !== challenge.checkingUntil) return;
        delete item.checkingUntil;
        if (result?.status !== "approved") return;
        item.state = "approved";
        for (const { rateKey, expiresAt } of item.counted || []) {
          const rate = records[rateKey];
          if (rate?.expiresAt === expiresAt && rate.count > 0) rate.count--;
        }
      });
    }
    check(result?.status === "approved", "That code is incorrect or expired.", 400);
  }

  function take(records, challengeId, purpose, actor, phone) {
    const item = records[smsChallengeKey(challengeId)];
    check(item?.expiresAt > clock() && item.state === "approved" && item.purpose === purpose &&
      item.actorId === actor?.id && (!phone || phone === item.phone),
      "Verify this mobile number with a text code first.", 403);
    item.state = "used";
    return item;
  }

  return { enabled, required: enabled, ownerPhone, adminPhone, start, approve, take };
}
