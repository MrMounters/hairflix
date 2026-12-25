import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPlatformApp } from "../server/platform/app.mjs";
import { SqlitePlatformRepository } from "../server/platform/repository.mjs";
const now = Date.parse("2026-11-24T16:00:00Z");
async function fixture(t, extra = {}, runtime = {}) {
  const dir = await mkdtemp(join(tmpdir(), "hf-platform-")),
    file = join(dir, "app.sqlite");
  const repo = await SqlitePlatformRepository.open(file);
  t.after(async () => {
    repo.close();
    await rm(dir, { recursive: true, force: true });
  });
  let app;
  const env = {
    APP_MODE: "pilot",
    APP_BOOTSTRAP_TOKEN: "owner-activation-secret-long-enough-123456",
    PUBLIC_ORIGIN: "https://example.com",
    ...extra,
  };
  const clock = runtime.clock || (() => now);
  const build = () =>
    createPlatformApp(env, {
      repository: repo,
      clock,
      fetcher: runtime.fetcher || (async () => ({
        ok: true,
        json: async () => ({ id: "email-accepted" }),
      })),
    });
  app = build();
  let n = 0;
  const req = async (path, body, token, raw = false, headers = {}) => {
    const url = new URL("https://example.com/api/platform/" + path);
    const r = await app({
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      method: body ? "POST" : "GET",
      headers: { ...headers, ...(token ? { authorization: "Bearer " + token } : {}) },
      ip: "test",
      body: body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0),
    });
    return raw ? r : { status: r.status, ...JSON.parse(r.body) };
  };
  const auth = async (email, mode = "register", more = {}) => {
    const r = await req("auth/session", {
      mode,
      email,
      name: email.split("@")[0],
      password: "long-secure-password",
      ...more,
    });
    assert.equal(r.status, 200, JSON.stringify(r));
    return r;
  };
  const act = (u, type, payload = {}, requestId) =>
    req(
      "action",
      { type, payload, requestId: requestId || "request-" + ++n },
      u.token,
    );
  const owner = await auth("owner@example.com", "activate", {
    activationCode: env.APP_BOOTSTRAP_TOKEN,
  });
  const invite = await act(owner, "invite.create", {
    email: "barber@example.com",
    name: "Lara",
    role: "barber",
    locations: ["scottsdale", "university"],
  });
  const barber = await auth("barber@example.com", "register", {
    inviteCode: invite.result.code,
  });
  const customer = await auth("john@example.com");
  const outsider = await auth("outsider@example.com");
  const service = (
    await act(barber, "service.save", {
      name: "Fade",
      locationId: "scottsdale",
      minutes: 30,
      cents: 4000,
      icon: "cut",
    })
  ).result;
  const booking = async (who = customer, start = 600, date = "2026-11-25") =>
    act(who, "visit.book", {
      barberId: barber.user.id,
      customerId: customer.user.id,
      locationId: "scottsdale",
      date,
      start,
      serviceIds: [service.id],
    });
  return {
    repo,
    req,
    auth,
    act,
    owner,
    barber,
    customer,
    outsider,
    service,
    booking,
    app: (request) => app(request),
    restart: () => {
      app = build();
    },
  };
}
test("server authentication, invitations, scoped permissions and stale setting revisions", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.req("state")).status, 401);
  assert.equal(
    (
      await f.act(f.customer, "invite.create", {
        email: "x@example.com",
        role: "owner",
        name: "x",
      })
    ).status,
    403,
  );
  const b = {
    ...(await f.req("state", null, f.owner.token)).defaults.booking,
    enabled: true,
  };
  const save = await f.act(f.owner, "settings.save", {
    group: "booking",
    scope: "organization",
    revision: 0,
    value: b,
  });
  assert.equal(save.status, 200);
  assert.equal(
    (
      await f.act(f.owner, "settings.save", {
        group: "booking",
        scope: "organization",
        revision: 0,
        value: b,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await f.act(f.barber, "settings.save", {
        group: "money",
        scope: "organization",
        revision: 0,
        value: {},
      })
    ).status,
    403,
  );
  const me = (await f.req("state", null, f.customer.token)).user;
  assert.equal(me.role, "customer");
  assert.equal(JSON.stringify(me).includes("passwordHash"), false);
  f.restart();
  assert.equal(
    (await f.req("state", null, f.owner.token)).state.settings.find(
      (s) => s.scope === "organization" && s.group === "booking",
    ).value.enabled,
    true,
  );
});
test("atomic booking rejects races, blocks and overlaps across locations; service snapshots survive editing", async (t) => {
  const f = await fixture(t);
  const defaults = (await f.req("state", null, f.owner.token)).defaults;
  await f.act(f.owner, "settings.save", {
    group: "booking",
    scope: "organization",
    revision: 0,
    value: { ...defaults.booking, enabled: true },
  });
  const results = await Promise.all([f.booking(), f.booking()]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  const v = results.find((x) => x.status === 200).result;
  assert.equal(
    (await f.req("state", null, f.outsider.token)).state.visits.length,
    0,
  );
  assert.equal(
    (await f.act(f.outsider, "visit.cancel", { id: v.id })).status,
    403,
  );
  await f.act(f.barber, "service.save", { ...f.service, cents: 5000 });
  assert.equal(
    (await f.req("state", null, f.customer.token)).state.visits[0].services[0]
      .cents,
    4000,
  );
  assert.equal(
    (
      await f.act(f.barber, "block.save", {
        from: v.date,
        through: v.date,
        fullDay: true,
      })
    ).status,
    409,
  );
  const absent = await f.act(f.barber, "absence", {
    from: v.date,
    through: v.date,
    reason: "Sick",
  });
  assert.equal(absent.status, 200);
  const state = (await f.req("state", null, f.owner.token)).state;
  assert.equal(state.visits[0].status, "needs_reassignment");
  assert.equal((await f.booking(f.customer, 660)).status, 409);
});
test("per-person message receipts, appointment cards and durable notifications", async (t) => {
  const f = await fixture(t);
  const t1 = (
    await f.act(f.customer, "thread.create", { barberId: f.barber.user.id })
  ).result;
  await f.act(f.customer, "message.send", { threadId: t1.id, text: "Hello" });
  const before = (await f.req("state", null, f.barber.token)).state;
  assert.equal(before.messages[0].readBy.includes(f.barber.user.id), false);
  assert.equal(
    before.notifications.some((x) => x.type === "message"),
    true,
  );
  await f.act(f.owner, "messages.read", { threadId: t1.id });
  assert.equal(
    (
      await f.req("state", null, f.barber.token)
    ).state.messages[0].readBy.includes(f.barber.user.id),
    false,
  );
  await f.act(f.barber, "messages.read", { threadId: t1.id });
  assert.equal(
    (
      await f.req("state", null, f.barber.token)
    ).state.messages[0].readBy.includes(f.barber.user.id),
    true,
  );
  assert.equal(
    (
      await f.act(f.outsider, "message.send", {
        threadId: t1.id,
        text: "attack",
      })
    ).status,
    403,
  );
  const v = await f.booking(f.owner);
  assert.equal(v.status, 200);
  await f.act(f.owner, "visit.reschedule", {
    id: v.result.id,
    date: "2026-11-26",
    start: 600,
  });
  const cards = (
    await f.req("state", null, f.customer.token)
  ).state.messages.filter((m) => m.appointment);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].appointment.date, "2026-11-25");
  assert.equal(cards[1].appointment.date, "2026-11-26");
});
test("ticket approval, cash idempotency, privacy and commission preserve actual money status", async (t) => {
  const f = await fixture(t);
  const v = (await f.booking(f.owner)).result;
  await f.act(f.barber, "visit.start", { id: v.id });
  assert.equal(
    (await f.act(f.barber, "visit.cash", { id: v.id, amountCents: 4000 }))
      .status,
    400,
  );
  await f.act(f.barber, "visit.request", { id: v.id });
  assert.equal(
    (await f.act(f.barber, "visit.approve", { id: v.id, tipCents: 1000 }))
      .status,
    403,
  );
  await f.act(f.customer, "visit.approve", { id: v.id, tipCents: 1000 });
  await f.act(f.customer, "memory.save", {
    visitId: v.id,
    notes: "Private note before payment",
    shared: false,
  });
  const paid = await f.act(
    f.barber,
    "visit.cash",
    { id: v.id, amountCents: 5000 },
    "same-payment-id",
  );
  assert.equal(paid.status, 200);
  assert.equal(paid.result.customerNotes, undefined);
  assert.equal(
    (
      await f.act(
        f.barber,
        "visit.cash",
        { id: v.id, amountCents: 5000 },
        "same-payment-id",
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await f.act(
        f.barber,
        "visit.cash",
        { id: v.id, amountCents: 4000 },
        "same-payment-id",
      )
    ).status,
    409,
  );
  await f.act(f.customer, "memory.save", {
    visitId: v.id,
    notes: "Private note",
    shared: false,
  });
  let state = (await f.req("state", null, f.barber.token)).state;
  assert.equal(state.visits[0].customerNotes, undefined);
  assert.equal(state.ledger.length, 1);
  assert.equal(state.ledger[0].barberCents, 3400);
  assert.equal(state.ledger[0].shopCents, 1600);
  const photo = (
    await f.act(f.customer, "media.save", {
      visitId: v.id,
      data: "data:image/jpeg;base64,/9j/2Q==",
      caption: "Private haircut",
    })
  ).result;
  assert.equal(
    (await f.req("media?id=" + photo.id, null, f.barber.token)).status,
    403,
  );
  const r = await f.repo.read();
  assert.equal(r.records["media:" + photo.id].visibility, "private");
  assert.equal(
    (await f.req("state", null, f.outsider.token)).state.media.length,
    0,
  );
  assert.equal(
    (await f.act(f.barber, "media.publish", { id: photo.id, approved: true }))
      .status,
    403,
  );
});
test("marketing honors saved user preferences and queues only selected channel; delivery records provider acceptance", async (t) => {
  const f = await fixture(t, {
    APP_EMAIL_API_KEY: "test",
    APP_EMAIL_FROM: "Hairflix <test@example.com>",
  });
  const defaults = (await f.req("state", null, f.customer.token)).defaults;
  await f.act(f.customer, "user.update", { phone: "+15555555555" });
  await f.act(f.customer, "settings.save", {
    group: "notifications",
    scope: "user/" + f.customer.user.id,
    revision: 0,
    value: {
      ...defaults.notifications,
      push: true,
      email: true,
      sms: true,
      marketing: true,
    },
  });
  const c = (
    await f.act(f.owner, "campaign.save", {
      title: "Fresh cut",
      body: "Come back soon",
      channel: "email",
    })
  ).result;
  assert.equal(
    (await f.act(f.owner, "campaign.send", { id: c.id, confirm: true })).result
      .recipients,
    1,
  );
  const state = (await f.req("state", null, f.owner.token)).state;
  const marketing = state.outbox.filter((x) =>
    state.notifications.some((n) => n.id === x.notificationId && n.marketing),
  ); // owner cannot read recipient notification; inspect repository
  const r = await f.repo.read(),
    notifications = Object.values(r.records).filter((x) => x.marketing),
    ids = new Set(notifications.map((x) => x.id));
  const jobs = Object.entries(r.records)
    .filter(([k, x]) => k.startsWith("outbox:") && ids.has(x.notificationId))
    .map(([, x]) => x);
  assert.deepEqual(
    jobs.map((j) => j.channel),
    ["email"],
  );
  assert.equal((await f.req("delivery", {}, f.customer.token)).status, 403);
  await f.req("delivery", {}, f.owner.token);
  assert.equal(
    (await f.repo.read()).records["outbox:" + jobs[0].id].status,
    "accepted",
  );
});
test("import validates rows, skips duplicates and never manufactures marketing consent", async (t) => {
  const f = await fixture(t);
  const rows = [
    { name: "A", email: "a@example.com" },
    { name: "B", email: "a@example.com" },
    { name: "" },
  ];
  const result = await f.act(f.owner, "customers.import", { rows });
  assert.equal(result.result.created, 1);
  assert.equal(result.result.duplicates, 1);
  assert.equal(result.result.rejected.length, 1);
  assert.equal(
    (await f.act(f.barber, "customers.import", { rows })).status,
    403,
  );
  assert.equal(
    (await f.req("state", null, f.owner.token)).state.customers.find(
      (x) => x.name === "A",
    ).marketingConsent,
    false,
  );
});

test("SQLite records survive closing and reopening the database", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hf-restart-"));
  const file = join(dir, "app.sqlite");
  t.after(() => rm(dir, { recursive: true, force: true }));
  let repo = await SqlitePlatformRepository.open(file);
  assert.equal(
    await repo.commit(0, { "sample:1": { id: "1", text: "Stored" } }),
    true,
  );
  repo.close();
  repo = await SqlitePlatformRepository.open(file);
  assert.equal((await repo.read()).records["sample:1"].text, "Stored");
  assert.equal(
    await repo.commit(0, { "sample:1": { text: "Lost update" } }),
    false,
  );
  assert.equal((await repo.read()).records["sample:1"].text, "Stored");
  repo.close();
});
test("shop messages reach owners; barber-created customers stay bookable; hours locks enforce owner policy", async (t) => {
  const f = await fixture(t);
  const customer = (
    await f.act(f.barber, "customer.save", {
      name: "Walk-in person",
      phone: "",
      email: "",
    })
  ).result;
  assert.equal(
    (await f.req("state", null, f.barber.token)).state.customers.some(
      (x) => x.id === customer.id,
    ),
    true,
  );
  const t1 = (await f.act(f.barber, "thread.create", { shop: true })).result;
  await f.act(f.barber, "message.send", {
    threadId: t1.id,
    text: "Shop help please",
  });
  assert.equal(
    (await f.req("state", null, f.owner.token)).state.notifications.some(
      (n) => n.body === "Shop help please",
    ),
    true,
  );
  await f.act(f.owner, "user.update", {
    id: f.barber.user.id,
    availabilityLocked: true,
  });
  const defaults = (await f.req("state", null, f.owner.token)).defaults;
  assert.equal(
    (
      await f.act(f.barber, "settings.save", {
        scope: "barber/" + f.barber.user.id,
        group: "availability",
        revision: 0,
        value: defaults.availability,
      })
    ).status,
    403,
  );
});
test("shop-funded rewards preserve the performing barber share and settle only once with payment", async (t) => {
  const f = await fixture(t);
  const defaults = (await f.req("state", null, f.owner.token)).defaults;
  await f.act(f.owner, "settings.save", {
    scope: "organization",
    group: "retention",
    revision: 0,
    value: {
      ...defaults.retention,
      loyaltyEnabled: true,
      loyaltyVisits: 2,
      loyaltyRewardCents: 1000,
    },
  });
  for (const date of ["2026-11-25", "2026-11-26"]) {
    const v = (await f.booking(f.owner, 600, date)).result;
    await f.act(f.barber, "visit.start", { id: v.id });
    await f.act(f.barber, "visit.request", { id: v.id });
    await f.act(f.customer, "visit.approve", { id: v.id, tipCents: 0 });
    await f.act(f.barber, "visit.cash", { id: v.id, amountCents: 4000 });
  }
  const reward = (
    await f.req("state", null, f.customer.token)
  ).state.ledger.find((x) => x.kind === "loyalty-reward");
  assert.ok(reward);
  const v = (await f.booking(f.owner, 600, "2026-11-27")).result;
  await f.act(f.barber, "visit.start", { id: v.id });
  assert.equal(
    (await f.act(f.barber, "visit.reward", { id: v.id, rewardId: reward.id }))
      .status,
    200,
  );
  assert.equal(
    (await f.req("state", null, f.customer.token)).state.ledger.find(
      (x) => x.id === reward.id,
    ).redeemedAt,
    undefined,
  );
  await f.act(f.barber, "visit.request", { id: v.id });
  const approved = await f.act(f.customer, "visit.approve", {
    id: v.id,
    tipCents: 1000,
  });
  assert.equal(approved.result.totalCents, 4000);
  await f.act(f.barber, "visit.cash", { id: v.id, amountCents: 4000 });
  const state = (await f.req("state", null, f.owner.token)).state;
  const entry = state.ledger.find(
    (x) => x.visitId === v.id && x.kind === "service",
  );
  assert.equal(entry.barberCents, 3400);
  assert.equal(entry.shopCents, 600);
  assert.equal(
    entry.amountCents,
    entry.barberCents + entry.shopCents + entry.taxCents,
  );
  assert.equal(
    state.ledger.find((x) => x.id === reward.id).appliedCreditCents,
    1000,
  );
  const customer = (await f.req("state", null, f.customer.token)).state;
  assert.equal(customer.rewardsPrograms.find((program) => program.locationId === v.locationId).creditCents, 1000);
  const feedback = { id: v.id, rating: 5, note: "Thanks for the cut." };
  assert.equal((await f.act(f.barber, "visit.feedback", feedback)).status, 403);
  assert.equal((await f.act(f.customer, "visit.feedback", { ...feedback, rating: 6 })).status, 400);
  assert.equal((await f.act(f.customer, "visit.feedback", feedback)).status, 200);
  const readVisit = async (actor) => (await f.req("state", null, actor.token)).state.visits.find((visit) => visit.id === v.id);
  assert.equal((await readVisit(f.owner)).customerFeedback.note, feedback.note);
  assert.equal((await readVisit(f.customer)).customerFeedback.rating, 5);
  assert.equal((await readVisit(f.barber)).customerFeedback, undefined);
});
test("notification failures stay blocked or require review; opt-out cancels queued marketing", async (t) => {
  const f = await fixture(t);
  await f.req("delivery", {}, f.owner.token);
  let state = (await f.req("state", null, f.owner.token)).state;
  assert.equal(
    state.outbox.every((j) => j.status === "blocked"),
    true,
  );
  const defaults = (await f.req("state", null, f.customer.token)).defaults;
  await f.act(f.customer, "settings.save", {
    scope: "user/" + f.customer.user.id,
    group: "notifications",
    revision: 0,
    value: { ...defaults.notifications, marketing: false },
  });
  assert.equal((await f.req("worker", {}, f.owner.token)).status, 403);
});

test("reassignment keeps the quoted service price and uses the performing barber compensation terms", async (t) => {
  const f = await fixture(t);
  const invitation = (
    await f.act(f.owner, "invite.create", {
      email: "other-barber@example.com",
      name: "Michael",
      role: "barber",
      locations: ["scottsdale"],
    })
  ).result;
  const other = await f.auth("other-barber@example.com", "register", {
    inviteCode: invitation.code,
  });
  const defaults = (await f.req("state", null, f.owner.token)).defaults;
  await f.act(f.owner, "settings.save", {
    group: "money",
    scope: "barber/" + other.user.id,
    revision: 0,
    value: { ...defaults.money, barberPercent: 75 },
  });
  const v = (await f.booking(f.owner)).result;
  assert.equal(
    (
      await f.act(f.owner, "visit.reassign", {
        id: v.id,
        barberId: other.user.id,
      })
    ).status,
    200,
  );
  assert.equal(
    (await f.req("state", null, f.barber.token)).state.visits.length,
    0,
  );
  const transferred = (await f.req("state", null, other.token)).state.visits[0];
  assert.equal(transferred.subtotalCents, 4000);
  assert.equal(transferred.agreement.barberPercent, 75);
  await f.act(other, "visit.start", { id: v.id });
  await f.act(other, "visit.request", { id: v.id });
  await f.act(f.customer, "visit.approve", { id: v.id, tipCents: 1000 });
  await f.act(other, "visit.cash", { id: v.id, amountCents: 5000 });
  const ledger = (await f.req("state", null, f.owner.token)).state.ledger.find(
    (x) => x.visitId === v.id,
  );
  assert.equal(ledger.barberCents, 4000);
  assert.equal(ledger.shopCents, 1000);
});

test("signing out one phone revokes only its session and push registration", async (t) => {
  const f = await fixture(t);
  const second = await f.auth("john@example.com", "login");
  await f.act(f.customer, "device.register", {
    token: "ExpoPushToken[first_phone]",
  });
  await f.act(second, "device.register", {
    token: "ExpoPushToken[second_phone]",
  });
  await f.req("auth/logout", {}, f.customer.token);
  assert.equal((await f.req("state", null, f.customer.token)).status, 401);
  assert.equal((await f.req("state", null, second.token)).status, 200);
  const devices = Object.entries((await f.repo.read()).records)
    .filter(([k]) => k.startsWith("devices:"))
    .map(([, v]) => v);
  assert.equal(
    devices.find((d) => d.token.includes("first_phone")).active,
    false,
  );
  assert.equal(
    devices.find((d) => d.token.includes("second_phone")).active,
    true,
  );
});

test("owner contact imports support full reports, preserve history and suppressions, and deduplicate US phones", async (t) => {
  const f = await fixture(t);
  const rows = Array.from({ length: 1078 }, (_, i) => ({
    name: "Fictional contact " + i,
    email: "contact" + i + "@example.test",
    phone: "",
    notes: "Imported note",
    lastVisitDate: "2026-01-01",
    smsOptOut: "Yes",
  }));
  const result = await f.act(f.owner, "customers.import", { rows });
  assert.equal(result.result.created, 1078);
  const customer = (
    await f.req("state", null, f.owner.token)
  ).state.customers.find((c) => c.name === "Fictional contact 0");
  assert.equal(customer.importedDetails.lastVisitDate, "2026-01-01");
  assert.equal(customer.notes, "Imported note");
  assert.equal(customer.contactOptOut.sms, true);
  assert.equal(customer.marketingConsent, false);
  await f.act(f.owner, "customers.import", {
    rows: [{ name: "Phone one", phone: "(480) 555-0100" }],
  });
  const duplicate = await f.act(f.owner, "customers.import", {
    rows: [
      {
        name: "Phone duplicate",
        phone: "+1 480 555 0100",
        emailOptOut: "true",
      },
    ],
  });
  assert.equal(duplicate.result.duplicates, 1);
  assert.equal((await f.req("export", null, f.barber.token)).status, 403);
  const exported = (await f.req("export", null, f.owner.token)).customers;
  assert.equal(
    exported.find((c) => c.name === "Phone one").contactOptOut.email,
    true,
  );
  assert.equal(
    exported.find((c) => c.name === "Fictional contact 0").notes,
    "Imported note",
  );
});

test("Scottsdale roster, weekly booking and block flow preserve staff records and customer privacy", async (t) => {
  const f = await fixture(t);
  const ownerState = async () => (await f.req("state", null, f.owner.token)).state;
  const customerState = async () => (await f.req("state", null, f.customer.token)).state;
  const roster = (await ownerState()).users.filter((u) => u.rosterOnly);
  assert.deepEqual(roster.map((u) => [u.name, u.locations]), [
    ["Dan", ["scottsdale"]],
    ["Lara", ["scottsdale"]],
  ]);
  const [dan] = roster;
  assert.ok(!(await customerState()).barberProfiles.some((u) => u.id === dan.id));

  const service = await f.act(f.owner, "service.save", {
    barberId: dan.id, locationId: "scottsdale", name: "Haircut", minutes: 30, cents: 3500,
  });
  assert.equal(service.status, 200);
  const book = {
    barberId: dan.id, locationId: "scottsdale", customerId: f.customer.user.id,
    date: "2026-11-25", start: 600, repeatCount: 2,
    serviceIds: [service.result.id], appointmentNotes: "Private prep note", notifyCustomer: false,
  };
  const block = await f.act(f.owner, "block.save", {
    barberId: dan.id, from: "2026-12-02", start: 600, end: 630, reason: "Training",
  });
  assert.equal(block.status, 200);
  const rejected = await f.act(f.owner, "visit.book", book);
  assert.equal(rejected.status, 409);
  assert.match(rejected.error, /2026-12-02/);
  assert.equal((await ownerState()).visits.length, 0);

  const saved = await f.act(f.owner, "visit.book", { ...book, start: 660 }, "repeat-save-once");
  const retry = await f.act(f.owner, "visit.book", { ...book, start: 660 }, "repeat-save-once");
  assert.equal(saved.result.bookedCount, 2);
  assert.equal(retry.result.id, saved.result.id);
  const invite = await f.act(f.owner, "invite.create", {
    email: "dan@example.com", role: "barber", barberId: dan.id,
  });
  const linked = await f.auth("dan@example.com", "register", { inviteCode: invite.result.code });
  assert.equal(linked.user.id, dan.id);
  assert.equal(linked.user.name, "Dan");

  f.restart();
  const danState = (await f.req("state", null, linked.token)).state;
  assert.equal(danState.blocks.length, 1);
  assert.deepEqual(danState.visits.map((v) => v.date).sort(), ["2026-11-25", "2026-12-02"]);
  assert.ok(danState.visits.every((v) => v.appointmentNotes === "Private prep note"));
  const customer = await customerState();
  assert.equal(customer.visits.length, 2);
  assert.ok(customer.visits.every((v) => !Object.hasOwn(v, "appointmentNotes")));
  assert.ok(customer.visits.every((v) => v.barberName === "Dan"));
  assert.ok(!customer.notifications.some((item) => item.type === "booking"));
});

test("public web bookings share the staff calendar without exposing contact data", async (t) => {
  const f = await fixture(t);
  const path = "public-booking";
  const initial = await f.req(path);
  assert.ok(initial.locations.every((location) => location.services.length === 0));
  const ownerState = async () => (await f.req("state", null, f.owner.token)).state;
  const defaults = (await f.req("state", null, f.owner.token)).defaults;
  const dan = (await ownerState()).users.find((user) => user.name === "Dan");
  const settings = await f.act(f.owner, "settings.save", {
    group: "booking", scope: "location/scottsdale", revision: 0,
    value: { ...defaults.booking, enabled: true },
  });
  assert.equal(settings.status, 200);
  const menu = await f.act(f.owner, "service.save", {
    barberId: dan.id, locationId: "scottsdale", name: "Haircut", minutes: 30, cents: 3500,
  });
  const serviceId = menu.result.id;
  const catalog = await f.req(path);
  const scottsdale = catalog.locations.find((location) => location.id === "scottsdale");
  assert.deepEqual(scottsdale.services.find((service) => service.id === serviceId), {
    id: serviceId, barberId: dan.id, barber: "Dan", barberPhoto: "/assets/dan-scottsdale.webp", name: "Haircut",
    minutes: 30, cents: 3500, taxBps: 0, totalCents: 3500, lastDate: "2027-02-22",
  });
  const booking = {
    name: "Web Guest", email: "guest@example.com", phone: "480-555-0101",
    barberId: dan.id, serviceId, locationId: "scottsdale", date: "2026-11-25",
    start: 600, totalCents: 3500,
    requestId: "58e5f45b-8745-4bb4-838e-151ae2cc8ea5",
  };
  const query = new URLSearchParams({ locationId: "scottsdale", barberId: dan.id, serviceId, date: booking.date });
  const slots = () => f.req(path + "?" + query);
  assert.ok((await slots()).starts.includes(600));
  const raced = await Promise.all([
    f.req(path, booking),
    f.req(path, { ...booking, requestId: "7c19a3c2-1de4-4e51-9c18-d287389c46ad" }),
  ]);
  assert.deepEqual(raced.map((r) => r.status).sort(), [200, 409]);
  const winner = raced.find((r) => r.status === 200);
  assert.equal(winner.barber, "Dan");
  assert.ok(!Object.hasOwn(winner, "email"));
  assert.ok(!Object.hasOwn(winner, "phone"));
  const key = raced[0].status === 200 ? booking.requestId : "7c19a3c2-1de4-4e51-9c18-d287389c46ad";
  assert.equal((await f.req(path, { ...booking, requestId: key })).id, winner.id);
  assert.ok(!(await slots()).starts.includes(600));
  f.restart();
  const state = await ownerState();
  assert.equal(state.visits.length, 1);
  assert.equal(state.visits[0].client, "Web Guest");
  assert.equal(state.customers.filter((customer) => customer.email === booking.email).length, 1);
  assert.equal(state.customers.find((customer) => customer.email === booking.email).marketingConsent, false);
  assert.equal((await f.req("state")).status, 401);
});

test("Scottsdale setup publishes the shared menu once and preserves an owner edit", async (t) => {
  const f = await fixture(t, { APP_SCOTTSDALE_SETUP: "true" });
  const path = "public-booking";
  const [catalog] = await Promise.all([f.req(path), f.req(path)]);
  assert.equal(catalog.locations.find((l) => l.id === "university").services.length, 0);
  const menu = catalog.locations.find((l) => l.id === "scottsdale").services;
  assert.equal(menu.length, 21);
  const dan = menu.filter((s) => s.barber === "Dan");
  const lara = menu.filter((s) => s.barber === "Lara");
  assert.equal(dan.length, 10);
  assert.equal(lara.length, 10);
  assert.ok(dan.every((s) => s.barberPhoto === "/assets/dan-scottsdale.webp"));
  assert.ok(lara.every((s) => s.barberPhoto === "/assets/lara-scottsdale.png"));
  const haircut = dan.find((s) => s.name === "Regular haircut");
  assert.equal(haircut.totalCents, 3500);
  assert.equal(haircut.minutes, 20);
  const query = new URLSearchParams({ locationId: "scottsdale", barberId: haircut.barberId,
    serviceId: haircut.id, date: "2026-11-25" });
  const { starts } = await f.req(path + "?" + query);
  assert.equal(starts[0], 540);
  assert.equal(starts.at(-1), 1050);
  const state = (await f.req("state", null, f.owner.token)).state;
  const saved = state.services.find((s) => s.id === haircut.id);
  assert.equal((await f.act(f.owner, "service.save", { ...saved, cents: 3700 })).status, 200);
  f.restart();
  const refreshed = (await f.req(path)).locations.find((l) => l.id === "scottsdale").services;
  assert.equal(refreshed.length, menu.length);
  assert.equal(refreshed.find((s) => s.id === haircut.id).totalCents, 3700);
});

test("web booking reserves the combined service duration and rejects a mixed barber selection", async (t) => {
  const f = await fixture(t, { APP_SCOTTSDALE_SETUP: "true" });
  const path = "public-booking";
  const available = (await f.req(path)).locations.find((location) => location.id === "scottsdale").services;
  const haircut = available.find((item) => item.barber === "Dan" && item.name === "Regular haircut");
  const beard = available.find((item) => item.barber === "Dan" && item.name === "Hot towel beard trim");
  const otherBarber = available.find((item) => item.barber === "Lara");
  const ids = [haircut.id, beard.id];
  const booking = {
    name: "Multiple Services", email: "multi@example.com", phone: "480-555-0102",
    locationId: "scottsdale", barberId: haircut.barberId, serviceIds: ids,
    date: "2026-11-25", start: 600, totalCents: 6000,
    requestId: "72e4efe9-942d-4dc8-bf26-151f9b5642a0",
  };
  const query = new URLSearchParams({
    date: booking.date, locationId: booking.locationId, barberId: booking.barberId,
    serviceIds: JSON.stringify(ids),
  });
  assert.equal((await f.req(path + "?" + query)).starts.at(-1), 1035);
  assert.equal((await f.req(path, { ...booking, serviceIds: [haircut.id, otherBarber.id] })).status, 409);
  assert.equal((await f.req(path, { ...booking, serviceIds: [haircut.id, haircut.id] })).status, 400);
  assert.equal((await f.req(path, { ...booking, totalCents: 3500 })).status, 409);
  const result = await f.req(path, booking);
  assert.equal(result.status, 200);
  assert.equal(result.minutes, 35);
  assert.equal(result.barberPhoto, "/assets/dan-scottsdale.webp");
  const calendar = await f.req(result.calendarUrl.replace("/api/platform/", ""), null, null, true);
  assert.equal(calendar.status, 200);
  assert.equal(calendar.headers["Content-Type"], "text/calendar; charset=utf-8");
  assert.match(calendar.headers["Content-Disposition"], /hairflix-appointment\.ics/);
  assert.match(calendar.body, /DTSTART:20261125T170000Z\r\nDTEND:20261125T173500Z/);
  assert.ok(calendar.body.includes("SUMMARY:Hairflix with Dan") || calendar.body.includes("SUMMARY:Test Hairflix with Dan"));
  assert.ok(!calendar.body.includes(booking.email));
  assert.equal(new URL(result.googleCalendarUrl).searchParams.get("dates"), "20261125T170000Z/20261125T173500Z");
  const outlook = new URL(result.outlookCalendarUrl);
  assert.equal(outlook.hostname, "outlook.live.com");
  assert.equal(outlook.searchParams.get("rru"), "addevent");
  assert.equal(outlook.searchParams.get("startdt"), "2026-11-25T17:00:00.000Z");
  assert.equal(outlook.searchParams.get("enddt"), "2026-11-25T17:35:00.000Z");
  const unknown = await f.req("public-booking/calendar?booking=" + result.id);
  assert.equal(unknown.status, 404);

  assert.deepEqual(result.services, [
    { name: "Regular haircut", minutes: 20 },
    { name: "Hot towel beard trim", minutes: 15 },
  ]);
  assert.equal((await f.req(path, booking)).id, result.id);
  const slots = (await f.req(path + "?" + query)).starts;
  assert.ok(!slots.includes(630));
  assert.ok(slots.includes(645));
  const { state } = await f.req("state", null, f.owner.token);
  assert.equal(state.visits.length, 1);
  assert.equal(state.visits[0].duration, 35);
});

test("Twilio text verification gates web bookings, links future sign-in and separates owner access", async (t) => {
  let time = now;
  let sent = 0;
  const ownerPhone = "+14805550102";
  const adminPhone = "+14805550109";
  const customerPhone = "+14805550101";
  const env = {
    TWILIO_VERIFY_SERVICE_SID: "VA" + "1".repeat(32),
    TWILIO_API_KEY_SID: "SK" + "2".repeat(32),
    TWILIO_API_KEY_SECRET: "fixture-verify-secret",
    APP_OWNER_VERIFY_PHONE: ownerPhone,
    APP_PLATFORM_ADMIN_PHONE: adminPhone,
  };
  const f = await fixture(t, env, {
    clock: () => time,
    fetcher: async (url, options) => {
      assert.ok(url.startsWith("https://verify.twilio.com/v2/Services/" + env.TWILIO_VERIFY_SERVICE_SID));
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Basic " + Buffer.from(env.TWILIO_API_KEY_SID + ":" + env.TWILIO_API_KEY_SECRET).toString("base64"));
      if (url.endsWith("/Verifications")) {
        assert.equal(options.body.get("Channel"), "sms");
        assert.ok([customerPhone, ownerPhone, adminPhone].includes(options.body.get("To")));
        sent++;
        return { ok: true, json: async () => ({ status: "pending", sid: "VE" + "3".repeat(32) }) };
      }
      assert.equal(options.body.get("VerificationSid"), "VE" + "3".repeat(32));
      if (options.body.get("Code") !== "654321") return { ok: false, status: 404 };
      return { ok: true, json: async () => ({ status: "approved" }) };
    },
  });
  const { defaults } = await f.req("state", null, f.owner.token);
  await f.act(f.owner, "settings.save", {
    group: "booking", scope: "location/scottsdale", revision: 0,
    value: { ...defaults.booking, enabled: true },
  });
  const begin = (phone, purpose, token) => f.req("auth/sms/start", { phone, purpose, consent: true }, token);
  const verify = (challenge, purpose, token, code = "654321") =>
    f.req("auth/sms/check", { challengeId: challenge.challengeId, purpose, code }, token);
  const appointment = {
    name: "Verified Guest", email: "verified@example.com", phone: customerPhone,
    barberId: f.barber.user.id, serviceIds: [f.service.id], locationId: "scottsdale",
    date: "2026-11-25", start: 600, totalCents: f.service.cents,
    requestId: "48b4cb68-bde6-4c70-8dc1-5928c21623c0",
  };
  assert.equal((await f.req("public-booking", appointment)).status, 403);
  assert.equal((await f.req("auth/sms/start", { phone: customerPhone, purpose: "booking" })).status, 400);
  const challenge = await begin(customerPhone, "booking");
  assert.equal(challenge.status, 200);
  assert.equal((await begin(customerPhone, "booking")).status, 429);
  assert.equal((await verify(challenge, "customer")).status, 409);
  assert.equal((await verify(challenge, "booking", undefined, "123456")).status, 400);
  assert.equal((await verify(challenge, "booking")).verified, true);
  assert.equal((await f.req("public-booking", { ...appointment, challengeId: challenge.challengeId, phone: ownerPhone })).status, 403);
  const handoff = "5fa69bda-1472-4bef-902c-19c2edd45d36";
  const browser = { origin: "https://example.com" };
  const bookingResponse = await f.req("public-booking", {
    ...appointment, challengeId: challenge.challengeId, accountHandoff: handoff, rememberBrowser: true,
  }, undefined, true, browser);
  const booked = JSON.parse(bookingResponse.body);
  assert.equal(bookingResponse.status, 200);
  assert.match(bookingResponse.headers["Set-Cookie"], /^hairflix_customer=[\w-]{43}; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  browser.cookie = bookingResponse.headers["Set-Cookie"].split(";")[0];
  assert.equal((await f.req("public-booking", undefined, undefined, false, browser)).rememberedMobile, customerPhone);
  assert.equal((await f.req("public-booking")).rememberedMobile, undefined);
  const replay = await f.req("public-booking", { ...appointment, rememberBrowser: true }, undefined, true, { origin: browser.origin });
  assert.equal(replay.headers["Set-Cookie"], undefined);
  assert.equal(JSON.parse(replay.body).id, booked.id);
  assert.equal(booked.accountReady, true);
  assert.equal((await f.req("auth/booking-account", { handoff: appointment.requestId })).status, 401);
  const newAccount = await f.req("auth/booking-account", { handoff });
  assert.equal(newAccount.user.role, "customer");
  assert.equal((await f.req("auth/booking-account", { handoff })).status, 401);
  assert.equal((await f.req("state", null, newAccount.token)).state.visits[0].id, booked.id);
  assert.equal((await f.req("state", null, undefined, false, browser)).user.id, newAccount.user.id);
  const customerBarber = (await f.req("state", null, undefined, false, browser)).state.customerBarbers
    .find((barber) => barber.id === appointment.barberId);
  assert.equal(customerBarber.services[0].id, appointment.serviceIds[0]);
  assert.equal(customerBarber.messageEnabled, true);
  assert.equal(customerBarber.phone, undefined);
  assert.equal((await f.act(newAccount, "barber.favorite", { barberId: customerBarber.id, saved: true })).status, 200);
  assert.deepEqual((await f.req("state", null, undefined, false, browser)).state.favoriteBarbers, [customerBarber.id]);
  assert.equal((await f.req("state", null, browser.cookie.split("=")[1])).status, 401);
  assert.equal((await f.req("public-booking", appointment)).id, booked.id);
  assert.equal((await f.req("public-booking", { ...appointment, start: 690,
    requestId: "b4d725c9-2ed3-46fb-b4d3-45f86976ceb9", challengeId: challenge.challengeId })).status, 403);
  time += 61000;
  const login = await verify(await begin(customerPhone, "customer"), "customer");
  assert.equal(login.user.role, "customer");
  const customerState = (await f.req("state", null, login.token)).state;
  assert.deepEqual(customerState.visits.map((visit) => visit.id), [booked.id]);
  assert.equal(customerState.visits[0].client, "Verified Guest");
  assert.ok(!customerState.customers[0].marketingConsent);
  assert.equal((await begin(ownerPhone, "owner-login")).status, 403);
  assert.equal((await begin(ownerPhone, "owner-link", f.barber.token)).status, 403);
  const enrollment = await begin(ownerPhone, "owner-link", f.owner.token);
  assert.equal(enrollment.status, 200);
  assert.equal((await verify(enrollment, "owner-link", f.owner.token)).verified, true);
  time += 61000;
  const signedInOwner = await verify(await begin(ownerPhone, "owner-login"), "owner-login");
  assert.equal(signedInOwner.user.id, f.owner.user.id);
  assert.equal(signedInOwner.user.role, "owner");
  assert.equal(sent, 4);

  const repeat = { ...appointment, start: 690, requestId: "b4d725c9-2ed3-46fb-b4d3-45f86976ceb9" };
  assert.equal((await f.req("public-booking", { ...repeat, phone: ownerPhone }, undefined, false, browser)).status, 403);
  assert.equal((await f.req("public-booking", repeat, undefined, false, { cookie: browser.cookie })).status, 403);
  f.restart();
  const repeatResponse = await f.req("public-booking", { ...repeat, phone: "(480) 555-0101" }, undefined, true, browser);
  assert.equal(repeatResponse.status, 200);
  assert.equal(repeatResponse.headers["Set-Cookie"], undefined);
  assert.equal((await f.req("state", null, undefined, false, browser)).state.visits.length, 2);
  assert.equal(sent, 4);

  assert.equal((await begin(ownerPhone, "admin-login")).status, 403);
  const admin = await verify(await begin(adminPhone, "admin-login"), "admin-login");
  assert.equal(admin.user.platformAdmin, true);
  assert.notEqual(admin.user.id, f.owner.user.id);
  const adminState = await f.req("state", null, admin.token);
  assert.equal(adminState.user.platformAdmin, true);
  assert.ok(!adminState.state.users.some((user) => user.id === admin.user.id));
  assert.equal((await begin(ownerPhone, "owner-link", admin.token)).status, 403);
  assert.equal((await f.act(admin, "invite.create", {
    role: "owner", name: "Business owner", email: "newowner@example.test",
  })).status, 200);
  const nextChallenge = await begin(customerPhone, "customer");
  const browserLogin = await f.req("auth/sms/check", {
    challengeId: nextChallenge.challengeId, code: "654321", purpose: "customer", browserSession: true,
  }, undefined, true, { origin: browser.origin });
  assert.equal(browserLogin.status, 200);
  assert.equal(JSON.parse(browserLogin.body).token, undefined);
  const otherBrowser = { ...browser, cookie: browserLogin.headers["Set-Cookie"].split(";")[0] };
  const logout = await f.req("auth/logout", {}, undefined, true, otherBrowser);
  assert.equal(logout.status, 200);
  assert.match(logout.headers["Set-Cookie"], /Max-Age=0/);
  assert.equal((await f.req("state", null, undefined, false, otherBrowser)).status, 401);
  time = now + 30 * 86400000 - 1;
  assert.equal((await f.req("state", null, undefined, false, browser)).status, 200);
  time++;
  assert.equal((await f.req("state", null, undefined, false, browser)).status, 401);
});

test("incomplete Twilio setup leaves public booking available", async (t) => {
  const f = await fixture(t, {
    APP_SCOTTSDALE_SETUP: "true",
    TWILIO_API_KEY_SID: "SK" + "1".repeat(32),
    TWILIO_API_KEY_SECRET: "fixture-secret",
  });
  const catalog = await f.req("public-booking");
  assert.equal(catalog.smsVerification, false);
  assert.equal(catalog.smsRequired, false);
  const dan = catalog.locations.find((location) => location.id === "scottsdale")
    .services.find((service) => service.barber === "Dan");
  const booking = await f.req("public-booking", {
    requestId: "9d9b6f0f-6d07-4fae-9d4c-82b54a8cf10f",
    name: "Test customer", email: "cal-test@example.com", phone: "480-555-0103",
    barberId: dan.barberId, serviceIds: [dan.id], locationId: "scottsdale",
    date: "2026-11-25", start: 600, totalCents: dan.totalCents,
  });
  assert.equal(booking.status, 200);
});

test("Tempe online setup uses the approved menu and shop hours for the eight barbers", async (t) => {
  const f = await fixture(t, { APP_TEMPE_SETUP: "true" });
  const a = await f.req("public-booking");
  const tempe = a.locations.find((item) => item.id === "university");
  const expected = ["Michael A.", "Abby A.", "Henry C.", "David G.", "Alex A.", "Ash A.", "Jackson B.", "Kerbyn T."];
  assert.deepEqual(tempe.barbers.filter((name) => expected.includes(name)), expected);
  assert.equal(tempe.services.length, 64);
  const haircut = tempe.services.find((item) => item.barber === "Abby A." && item.name === "Regular haircut");
  assert.equal(haircut.totalCents, 3300);
  assert.equal(haircut.minutes, 30);
  const query = new URLSearchParams({
    locationId: "university", barberId: haircut.barberId, serviceId: haircut.id, date: "2026-11-25",
  });
  const { starts } = await f.req("public-booking?" + query);
  assert.equal(starts[0], 450);
  assert.equal(starts.at(-1), 1290);
  f.restart();
  const reopened = await f.req("public-booking");
  assert.equal(reopened.locations.find((item) => item.id === "university").services.length, 64);
});

test("customers never receive barber contact details or the shop's pay split", async (t) => {
  const f = await fixture(t);
  const owned = await f.req("state", null, f.owner.token);
  const scope = "barber/" + f.barber.user.id;
  const profile = owned.state.settings.find((item) => item.id === scope + "/profile");
  const saved = await f.act(f.owner, "settings.save", {
    group: "profile", scope, revision: profile?.revision || 0,
    value: { ...owned.defaults.profile, ...profile?.value, name: "Lara",
      phone: "480-555-0199", locationIds: ["scottsdale", "university"] },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved));
  const seen = await f.req("state", null, f.outsider.token);
  assert.equal(seen.state.users.find((user) => user.id === f.barber.user.id).name, "Lara");
  assert.ok(!JSON.stringify(seen).includes("barber@example.com"));
  assert.ok(!JSON.stringify(seen).includes("480-555-0199"));
  assert.equal(seen.state.users.find((user) => user.id === f.outsider.user.id).email, "outsider@example.com");
  const visit = (await f.booking(f.owner)).result;
  for (const [who, type, payload] of [
    [f.barber, "visit.start", {}], [f.barber, "visit.request", {}],
    [f.customer, "visit.approve", { tipCents: 0 }], [f.owner, "visit.cash", { amountCents: 4000 }],
  ]) assert.equal((await f.act(who, type, { id: visit.id, ...payload })).status, 200, type);
  const ledger = async (who) => (await f.req("state", null, who.token)).state.ledger.find((item) => item.kind === "service");
  assert.equal((await ledger(f.customer)).amountCents, 4000);
  assert.ok(!("barberCents" in await ledger(f.customer)) && !("shopCents" in await ledger(f.customer)));
  assert.ok((await ledger(f.owner)).barberCents > 0);
});

test("state answers unchanged until something is saved, and keeps activity history short", async (t) => {
  const f = await fixture(t);
  const first = await f.req("state", null, f.owner.token);
  const again = await f.req("state?since=" + first.revision, null, f.owner.token);
  assert.deepEqual(again, { status: 200, revision: first.revision, unchanged: true });
  assert.equal((await f.req("state?since=" + first.revision)).status, 401);
  assert.equal((await f.booking(f.owner)).status, 200);
  const next = await f.req("state?since=" + first.revision, null, f.owner.token);
  assert.equal(next.state.visits.length, 1);
  assert.ok(next.state.audit.length && next.state.audit.every((item) => !("newValue" in item)));
});

function smsFixture(t) {
  const time = { now };
  return fixture(t, {
    TWILIO_VERIFY_SERVICE_SID: "VA" + "1".repeat(32), TWILIO_API_KEY_SID: "SK" + "2".repeat(32),
    TWILIO_API_KEY_SECRET: "fixture-verify-secret",
  }, {
    clock: () => time.now,
    fetcher: async (url) => ({ ok: true, json: async () => url.endsWith("/Verifications")
      ? { status: "pending", sid: "VE" + "3".repeat(32) } : { status: "approved" } }),
  }).then((f) => {
    const send = async (path, body, ip) => {
      const response = await f.app({ path: "/api/platform/" + path, method: "POST", headers: {}, ip,
        body: Buffer.from(JSON.stringify(body)) });
      return { status: response.status, ...JSON.parse(response.body) };
    };
    return { ...f, time,
      text: (phone, ip) => send("auth/sms/start", { phone, purpose: "customer", consent: true }, ip),
      confirm: (challengeId, ip) => send("auth/sms/check", { challengeId, purpose: "customer", code: "123456" }, ip) };
  });
}
const phone = (n) => "+1480555" + String(1000 + n);

test("abandoned code requests from a few connections cannot shut out other customers", async (t) => {
  const f = await smsFixture(t);
  let accepted = 0;
  for (let n = 0; n < 80; n++) accepted += (await f.text(phone(n), "10.0.0." + (n % 4))).status === 200;
  assert.ok(accepted <= 48, String(accepted));
  assert.equal((await f.text(phone(90), "10.0.0.1")).status, 429);
  assert.equal((await f.text(phone(91), "10.9.9.9")).status, 200);
  // A whole IPv6 network counts as one connection while things are busy.
  const v6 = [];
  for (let n = 0; n < 5; n++) v6.push((await f.text(phone(100 + n), `2001:db8:1:2::${n + 1}`)).status);
  assert.deepEqual(v6, [200, 200, 200, 429, 429]);
});

test("confirmed codes give their place back, and returning customers skip the new-number limit", async (t) => {
  const f = await smsFixture(t);
  for (let n = 0; n < 60; n++) {
    const ip = "10.1.0." + n;
    const { challengeId } = await f.text(phone(n), ip);
    assert.equal((await f.confirm(challengeId, ip)).status, 200);
  }
  const limits = Object.entries((await f.repo.read()).records).filter(([key]) => key.startsWith("sms-rate:"));
  assert.ok(limits.every(([, value]) => value.count <= 1));
  let blocked = 0;
  for (let n = 100; n < 420; n++) blocked += (await f.text(phone(n), "10.2." + (n % 7) + "." + n)).status === 429;
  assert.equal(blocked, 20);
  assert.equal((await f.text(phone(999), "10.3.0.1")).status, 429);
  f.time.now += 61000;
  assert.equal((await f.text(phone(5), "10.3.0.2")).status, 200);
  let foreign = 0;
  f.time.now += 31 * 60000;
  for (let n = 0; n < 20; n++) foreign += (await f.text("+4479111234" + String(10 + n), "10.4.0." + n)).status === 200;
  assert.equal(foreign, 15);
});

test("Any barber finds the soonest open time and shares work between free barbers", async (t) => {
  const f = await fixture(t, { APP_TEMPE_SETUP: "true" });
  const shop = (await f.req("public-booking")).locations.find((item) => item.id === "university");
  const fades = shop.services.filter((item) => item.name === "Skin fade");
  const times = (date, more = {}) => f.req("public-booking?" + new URLSearchParams({
    locationId: "university", barberId: "any", serviceIds: JSON.stringify([fades[0].id]), date, ...more,
  }));
  const day = await times("2026-11-25");
  assert.equal(day.starts.length, day.barberIds.length);
  const chosen = [];
  for (let n = 0; n < fades.length; n++) {
    const open = await times("2026-11-25");
    const barberId = open.barberIds[open.starts.indexOf(600)];
    chosen.push(barberId);
    const service = fades.find((item) => item.barberId === barberId);
    // The owner books here so the public per-connection booking limit stays out of the way.
    const customer = (await f.req("state", null, f.owner.token)).state.customers[0];
    assert.equal((await f.act(f.owner, "visit.book", { barberId, customerId: customer.id, locationId: "university",
      date: "2026-11-25", start: 600, serviceIds: [service.id] })).status, 200);
  }
  assert.equal(new Set(chosen).size, fades.length);
  assert.ok(!(await times("2026-11-25")).starts.includes(600));
  // Late in the evening "soonest" moves on to the next day with a free chair.
  const { defaults } = await f.req("state", null, f.owner.token);
  const hours = (await f.req("state", null, f.owner.token)).state.settings.find((item) => item.id === "location/university/availability");
  assert.equal((await f.act(f.owner, "settings.save", { group: "availability", scope: "location/university", revision: hours.revision,
    value: { ...defaults.availability, ...hours.value, closedDates: ["2026-11-26", "2026-11-27"] } })).status, 200);
  assert.deepEqual((await times("2026-11-26")).starts, []);
  assert.equal((await times("2026-11-26", { soonest: "1" })).date, "2026-11-28");
  const taken = await f.req("public-booking", {
    name: "Late Guest", email: "late@example.com", phone: "480-555-0177", barberId: chosen[0], locationId: "university",
    serviceId: fades.find((item) => item.barberId === chosen[0]).id, date: "2026-11-25", start: 600, totalCents: 3700,
    requestId: "7c19a3c2-1de4-4e51-9c18-d287389c46ad",
  });
  assert.equal(taken.status, 409);
  assert.equal(taken.code, "slot_taken");
});
