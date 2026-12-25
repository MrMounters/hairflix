import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { connect } from "node:net";
import { gunzipSync } from "node:zlib";
import { RedisPlatformRepository, SqlitePlatformRepository } from "../server/platform/repository.mjs";
import { compress } from "../server/compress.mjs";

test("drafts copy records on use and report only real edits", async (t) => {
  const repo = await SqlitePlatformRepository.open(":memory:");
  t.after(() => repo.close());
  await repo.commit(0, { "a:1": { n: 1 }, "a:2": { n: 2 }, "b:1": { list: [1] } });
  const snapshot = await repo.read();
  const draft = snapshot.draft();
  draft.view["b:1"].list.push(2);
  delete draft.view["a:1"];
  draft.view["a:3"] = { n: 3 };
  assert.equal(draft.view["a:2"].n, 2);
  assert.deepEqual(draft.changes(), { "b:1": { list: [1, 2] }, "a:1": null, "a:3": { n: 3 } });
  assert.deepEqual(Object.keys(draft.view), ["a:2", "a:3", "b:1"]);
  assert.deepEqual(Object.keys(snapshot.records), ["a:1", "a:2", "b:1"]);
  assert.throws(() => snapshot.records["b:1"].list.push(3), TypeError);
});

test("a commit never changes a snapshot another request is reading", async (t) => {
  const repo = await SqlitePlatformRepository.open(":memory:");
  t.after(() => repo.close());
  await repo.commit(0, { "a:1": { n: 1 } });
  const before = await repo.read();
  const value = { n: 2 };
  await repo.commit(1, { "a:1": value });
  value.n = 99;
  assert.equal(before.records["a:1"].n, 1);
  assert.equal((await repo.read()).records["a:1"].n, 2);
});

const hasRedis = spawnSync("redis-server", ["--version"]).status === 0;
// Speaks just enough of the Redis protocol to stand in for the Upstash REST endpoint.
async function redisServer(t) {
  const port = 20000 + (process.pid % 20000);
  const server = spawn("redis-server", ["--port", String(port), "--save", "", "--bind", "127.0.0.1"]);
  let socket;
  for (let n = 0; n < 50 && !socket; n++)
    socket = await new Promise((done) => {
      const attempt = connect(port, "127.0.0.1", () => done(attempt));
      attempt.on("error", () => setTimeout(done, 50));
    });
  t.after(() => { socket?.destroy(); server.kill(); });
  let buffer = Buffer.alloc(0), waiting = [];
  const parse = (at) => {
    const end = buffer.indexOf("\r\n", at);
    if (end < 0) return null;
    const line = buffer.toString("utf8", at + 1, end), next = end + 2, type = String.fromCharCode(buffer[at]);
    if (type === ":") return [Number(line), next];
    if (type === "+") return [line, next];
    if (type === "-") return [Error(line), next];
    if (type === "$") {
      const length = Number(line);
      if (length < 0) return [null, next];
      if (buffer.length < next + length + 2) return null;
      return [buffer.toString("utf8", next, next + length), next + length + 2];
    }
    const items = [];
    let cursor = next;
    for (let n = 0; n < Number(line); n++) {
      const item = parse(cursor);
      if (!item) return null;
      items.push(item[0]);
      cursor = item[1];
    }
    return [items, cursor];
  };
  socket.on("data", (data) => {
    buffer = Buffer.concat([buffer, data]);
    for (let reply; buffer.length && (reply = parse(0));) {
      buffer = buffer.subarray(reply[1]);
      waiting.shift()(reply[0]);
    }
  });
  const command = (parts) => new Promise((done, fail) => {
    waiting.push((value) => value instanceof Error ? fail(value) : done(value));
    socket.write(`*${parts.length}\r\n` + parts.map((part) =>
      `$${Buffer.byteLength(String(part))}\r\n${part}\r\n`).join(""));
  });
  const kinds = [];
  const fetcher = async (url, { body }) => {
    const result = await command(JSON.parse(body));
    if (Array.isArray(result)) kinds.push(result[1] + ":" + result[2].length / 2);
    return { ok: true, json: async () => ({ result }) };
  };
  return { command, kinds, open: () => new RedisPlatformRepository("http://redis.test", "token", fetcher) };
}

test("servers sharing Redis fetch only what changed, even beside a release without the change log",
  { skip: !hasRedis && "redis-server is not installed" }, async (t) => {
    const { command, kinds, open } = await redisServer(t);
    const one = open(), two = open();
    assert.equal((await one.read()).revision, 0);
    assert.ok(await one.commit(0, { "a:1": { n: 1 }, "a:2": { n: 2 } }));
    assert.equal((await two.read()).records["a:2"].n, 2);
    assert.ok(await one.commit(1, { "a:1": { n: 10 }, "a:2": null, "a:3": { name: "Zoë" } }));
    assert.equal(await two.commit(1, { "a:1": { n: 0 } }), false);
    kinds.length = 0;
    let seen = (await two.read()).records;
    assert.deepEqual({ ...seen }, { "a:1": { n: 10 }, "a:3": { name: "Zoë" } });
    await two.read();
    assert.deepEqual(kinds, ["changed:3", "changed:0"]);

    // The previous release writes records and the revision, but not the log.
    await command(["HSET", one.keys[1], "a:1", JSON.stringify({ n: 11 })]);
    await command(["SET", one.keys[0], "3"]);
    kinds.length = 0;
    assert.equal((await one.read()).records["a:1"].n, 11);
    assert.ok(await one.commit(3, { "a:4": { n: 4 } }));
    seen = (await two.read()).records;
    assert.equal(seen["a:1"].n, 11);
    assert.equal(seen["a:4"].n, 4);
    assert.deepEqual(kinds, ["all:2", "all:3"]);
    assert.ok(await two.commit(4, { "a:4": { n: 5 } }));
    kinds.length = 0;
    assert.equal((await one.read()).records["a:4"].n, 5);
    assert.deepEqual(kinds, ["changed:1"]);

    // Two servers racing on one revision: exactly one wins.
    const raced = await Promise.all([one.commit(5, { "a:5": { by: 1 } }), two.read().then(() => two.commit(5, { "a:5": { by: 2 } }))]);
    assert.deepEqual(raced.sort(), [false, true]);
    assert.deepEqual((await one.read()).records["a:5"], (await two.read()).records["a:5"]);
  });

test("large JSON responses are compressed only for clients that accept it", () => {
  const response = { status: 200, headers: { "Content-Type": "application/json", Vary: "Origin" }, body: JSON.stringify({ text: "x".repeat(5000) }) };
  const small = compress(response, "br, gzip");
  assert.equal(small.headers["Content-Encoding"], "gzip");
  assert.equal(small.headers.Vary, "Origin, Accept-Encoding");
  assert.equal(gunzipSync(small.body).toString(), response.body);
  assert.equal(compress(response, undefined), response);
  assert.equal(compress({ ...response, body: "{}" }, "gzip").body, "{}");
});
