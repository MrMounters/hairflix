import { RecordSet } from "./records.mjs";

// Atomic, versioned document records. SQLite for persistent Node hosts; Redis REST for serverless.
// Each server keeps the last revision in memory. Every read still asks storage for the
// current revision, so a cached copy is only reused while nothing has changed.
class CachedRepository {
  cache = null;
  async read() {
    const base = this.cache;
    // load() returns { revision, all } with every record, or { revision, changed }.
    const loaded = await this.load(base ? base.revision : -1);
    const next = loaded.all
      ? { revision: loaded.revision, set: RecordSet.from(loaded.all) }
      : loaded.revision === base.revision ? base
        : { revision: loaded.revision, set: base.set.with(loaded.changed) };
    this.remember(base, next);
    return this.snapshot(next);
  }
  async commit(revision, changes) {
    const base = this.cache;
    const written = Object.entries(changes)
      .map(([key, value]) => [key, value === null ? null : JSON.stringify(value)]);
    if (!(await this.save(revision, written))) return false;
    if (base?.revision === revision)
      this.remember(base, {
        revision: revision + 1,
        set: base.set.with(written.map(([key, value]) => [key, value && JSON.parse(value)])),
      });
    return true;
  }
  // Overlapping reads can finish out of order; an older result must not win.
  remember(base, next) {
    if (this.cache === base || next.revision > this.cache.revision) this.cache = next;
  }
  snapshot({ revision, set }) {
    return { revision, records: set.view, draft: () => set.draft() };
  }
}

export class SqlitePlatformRepository extends CachedRepository {
  static async open(filename) {
    const { DatabaseSync } = await import("node:sqlite");
    return new this(new DatabaseSync(filename));
  }
  constructor(db) {
    super();
    this.db = db;
    db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS hf_records (key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS hf_revision (id INTEGER PRIMARY KEY CHECK(id=1),value INTEGER NOT NULL); INSERT OR IGNORE INTO hf_revision VALUES(1,0);",
    );
  }
  async load(known) {
    this.db.exec("BEGIN");
    try {
      const revision = this.db.prepare("SELECT value FROM hf_revision WHERE id=1").get().value;
      if (revision === known) return { revision, changed: [] };
      return {
        revision,
        all: this.db.prepare("SELECT key,value FROM hf_records").all()
          .map((x) => [x.key, JSON.parse(x.value)]),
      };
    } finally {
      this.db.exec("COMMIT");
    }
  }
  async save(revision, written) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (
        this.db.prepare("SELECT value FROM hf_revision WHERE id=1").get()
          .value !== revision
      ) {
        this.db.exec("ROLLBACK");
        return false;
      }
      for (const [key, value] of written) {
        if (value === null)
          this.db.prepare("DELETE FROM hf_records WHERE key=?").run(key);
        else
          this.db
            .prepare(
              "INSERT INTO hf_records VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            )
            .run(key, value);
      }
      this.db.prepare("UPDATE hf_revision SET value=value+1 WHERE id=1").run();
      this.db.exec("COMMIT");
      return true;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  close() {
    this.db.close();
  }
}
// The change log lists which records changed at each revision, so a server that already has
// revision N fetches only what changed after it. "start" is the revision the log begins
// after and "head" the last one it covers. A release without the log can write to the same
// database: head then falls behind, readers reload everything, and the next commit restarts it.
const LOG_LENGTH = 5000;
const LOAD = `
local v=tonumber(redis.call('GET',KEYS[1]) or '0')
local known=tonumber(ARGV[1])
if known==v then return {v,'changed',{}} end
local head=tonumber(redis.call('HGET',KEYS[4],'head') or '-1')
local start=tonumber(redis.call('HGET',KEYS[4],'start') or '-1')
if known>=0 and known<v and head==v and start>=0 and start<=known then
  local out={}
  for _,key in ipairs(redis.call('ZRANGEBYSCORE',KEYS[3],'('..known,'+inf')) do
    out[#out+1]=key
    out[#out+1]=redis.call('HGET',KEYS[2],key) or ''
  end
  return {v,'changed',out}
end
return {v,'all',redis.call('HGETALL',KEYS[2])}`;
const COMMIT = `
local v=tonumber(redis.call('GET',KEYS[1]) or '0')
if v~=tonumber(ARGV[1]) then return 0 end
local start=tonumber(redis.call('HGET',KEYS[4],'start') or '-1')
if start<0 or tonumber(redis.call('HGET',KEYS[4],'head') or '-1')~=v then
  redis.call('DEL',KEYS[3])
  start=v
end
local n=tonumber(ARGV[2])
local i=3
for j=1,n do
  if ARGV[i+1]=='__delete__' then redis.call('HDEL',KEYS[2],ARGV[i])
  else redis.call('HSET',KEYS[2],ARGV[i],ARGV[i+1]) end
  redis.call('ZADD',KEYS[3],v+1,ARGV[i])
  i=i+2
end
local oldest=v+1-${LOG_LENGTH}
if start<oldest then
  redis.call('ZREMRANGEBYSCORE',KEYS[3],'-inf',oldest)
  start=oldest
end
redis.call('HSET',KEYS[4],'start',start,'head',v+1)
redis.call('SET',KEYS[1],v+1)
return 1`;
export class RedisPlatformRepository extends CachedRepository {
  constructor(url, token, fetcher = fetch) {
    super();
    this.url = url.replace(/\/$/, "");
    this.token = token;
    this.fetcher = fetcher;
    this.keys = [
      "hairflix:platform:v1:revision",
      "hairflix:platform:v1:records",
      "hairflix:platform:v1:changed",
      "hairflix:platform:v1:change-log",
    ];
  }
  async command(parts) {
    const r = await this.fetcher(this.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(parts),
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) throw Error("Persistent storage unavailable");
    const j = await r.json();
    if (j.error) throw Error("Persistent storage unavailable");
    return j.result;
  }
  async load(known) {
    const [revision, kind, flat] = await this.command(["EVAL", LOAD, this.keys.length, ...this.keys, known]);
    const list = [];
    for (let i = 0; i < flat.length; i += 2)
      list.push([flat[i], flat[i + 1] === "" ? null : JSON.parse(flat[i + 1])]);
    return { revision: Number(revision), [kind]: list };
  }
  async save(revision, written) {
    return 1 === (await this.command([
      "EVAL", COMMIT, this.keys.length, ...this.keys, revision, written.length,
      ...written.flatMap(([key, value]) => [key, value ?? "__delete__"]),
    ]));
  }
}
export function redisCredentials(env) {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN)
    return [env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN];
  if (env.KV_REST_API_URL && env.KV_REST_API_TOKEN)
    return [env.KV_REST_API_URL, env.KV_REST_API_TOKEN];
  return null;
}
export async function platformRepository(env) {
  const credentials = redisCredentials(env);
  if (credentials) return new RedisPlatformRepository(...credentials);
  if (env.APP_DATABASE_FILE)
    return SqlitePlatformRepository.open(env.APP_DATABASE_FILE);
  return null;
}
