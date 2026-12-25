// Records grouped by type, so a request only handles the groups it uses.
// Snapshots are shared between requests and never change; drafts copy a record
// the first time a transaction reads it and report only what was edited.
const sets = new WeakMap();
const typeOf = (key) => key.slice(0, Math.max(0, key.indexOf(":")));

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

function view(set) {
  const proxy = new Proxy({}, {
    get: (_, key) => typeof key === "string" ? set.get(key) : undefined,
    has: (_, key) => typeof key === "string" && set.get(key) !== undefined,
    ownKeys: () => [...set.groupNames()].flatMap((type) => set.keys(type)),
    getOwnPropertyDescriptor: (_, key) => {
      const value = typeof key === "string" ? set.get(key) : undefined;
      return value === undefined ? undefined
        : { value, enumerable: true, configurable: true, writable: true };
    },
    set: (_, key, value) => set.put(key, value),
    deleteProperty: (_, key) => set.put(key, undefined),
    defineProperty: () => false,
  });
  sets.set(proxy, set);
  return proxy;
}

export class RecordSet {
  constructor(groups = new Map()) {
    this.groups = groups;
    this.view = view(this);
  }
  static from(entries) {
    return new RecordSet().with(entries);
  }
  // Entries are [key, value] pairs; a null value removes the record.
  with(entries) {
    const groups = new Map(this.groups);
    const copied = new Set();
    for (const [key, value] of entries) {
      const type = typeOf(key);
      if (!copied.has(type)) {
        groups.set(type, new Map(groups.get(type)));
        copied.add(type);
      }
      if (value === null) groups.get(type).delete(key);
      else groups.get(type).set(key, value);
    }
    return new RecordSet(groups);
  }
  groupNames() {
    return this.groups.keys();
  }
  keys(type) {
    return [...(this.groups.get(type)?.keys() || [])];
  }
  get(key) {
    return freeze(this.groups.get(typeOf(key))?.get(key));
  }
  peek(key) {
    return this.get(key);
  }
  put() {
    return false;
  }
  draft() {
    return new RecordDraft(this);
  }
}

class RecordDraft {
  constructor(base) {
    this.base = base;
    this.touched = new Map();
    this.view = view(this);
  }
  groupNames() {
    return new Set([...this.base.groupNames(), ...this.touched.keys()]);
  }
  keys(type) {
    const touched = this.touched.get(type);
    const base = this.base.keys(type);
    if (!touched) return base;
    const known = new Set(base);
    return [...base, ...[...touched.keys()].filter((key) => !known.has(key))]
      .filter((key) => !touched.has(key) || touched.get(key) !== undefined);
  }
  get(key) {
    const type = typeOf(key);
    const touched = this.touched.get(type);
    if (touched?.has(key)) return touched.get(key);
    const value = this.base.groups.get(type)?.get(key);
    if (value === undefined) return undefined;
    const copy = structuredClone(value);
    this.put(key, copy);
    return copy;
  }
  peek(key) {
    const touched = this.touched.get(typeOf(key));
    return touched?.has(key) ? touched.get(key) : this.base.get(key);
  }
  put(key, value) {
    const type = typeOf(key);
    if (!this.touched.has(type)) this.touched.set(type, new Map());
    this.touched.get(type).set(key, value ?? undefined);
    return true;
  }
  changes() {
    const changes = {};
    for (const group of this.touched.values())
      for (const [key, value] of group) {
        const before = this.base.groups.get(typeOf(key))?.get(key);
        if (JSON.stringify(before) !== JSON.stringify(value)) changes[key] = value ?? null;
      }
    return changes;
  }
}

// The [key, value] pairs of one record type, optionally only those that match.
export function entries(records, type, match = () => true) {
  const set = sets.get(records);
  if (set) return set.keys(type).filter((key) => match(set.peek(key))).map((key) => [key, set.get(key)]);
  return Object.entries(records).filter(([key, value]) => key.startsWith(type + ":") && match(value));
}
export const rows = (records, type) => entries(records, type).map(([, value]) => value);

// The same values for reading only. A draft does not copy them, so scanning a large type is cheap.
export function peek(records, type) {
  const set = sets.get(records);
  return set ? set.keys(type).map((key) => set.peek(key)) : rows(records, type);
}
