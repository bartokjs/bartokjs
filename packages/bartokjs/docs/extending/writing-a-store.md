# Writing a store

Sessions, the cache, rate limits, and uploads all keep something somewhere. Bartok comes with stores for memory, Redis, Workers KV, the disk, and S3, and when yours is somewhere else, you write a store. In Express, every library has its own idea of what that is: `express-session` wants a class that extends its `Store`, with `get`, `set`, and `destroy` that take callbacks, and `express-rate-limit` wants `increment`, `decrement`, and `resetKey`. In Bartok a store is a plain object with two or three methods, and each method may return a value or a promise.

The usual reason to write one is the database that you already have. This page writes three stores over SQLite, with `node:sqlite`, which Node has built in. The SQL is ordinary, and it would look much the same for Postgres.

## A session store

A session store has three methods. `load` finds a session by its id, `save` writes one and returns its id, and `destroy` deletes one:

```ts
import { DatabaseSync } from "node:sqlite";
import { bartok, text } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { session, type SessionStore } from "bartokjs/session";

export function sqliteSessionStore(db: DatabaseSync): SessionStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      expires INTEGER NOT NULL
    )
  `);

  const select = db.prepare(
    "SELECT data FROM sessions WHERE id = ? AND expires > ?",
  );
  const upsert = db.prepare(`
    INSERT INTO sessions (id, data, expires) VALUES (?, ?, ?)
    ON CONFLICT (id) DO UPDATE
    SET data = excluded.data, expires = excluded.expires
  `);
  const remove = db.prepare("DELETE FROM sessions WHERE id = ?");

  return {
    load(id) {
      const row = select.get(id, Date.now());
      return row ? JSON.parse(row.data as string) : null;
    },
    save(id, data, maxAge) {
      id ??= crypto.randomUUID();
      upsert.run(id, JSON.stringify(data), Date.now() + maxAge);
      return id;
    },
    destroy(id) {
      remove.run(id);
    },
  };
}

const db = new DatabaseSync("app.db");

const app = bartok()
  .use(cookie())
  .use(
    session({
      store: sqliteSessionStore(db),
      defaultData: { visits: 0 },
      maxAge: 86400,
    }),
  )
  .get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
```

**`load` gets whatever the cookie said.** The id comes from the client, so it's a parameter of the query and never a part of it. When there's no such session, or it has expired, it returns `null`, and the visitor gets a new session. The store has to check the expiry itself. The cookie expires too, but only in a browser that plays by the rules. Anybody can keep sending an old one.

**`save` gets `null` when the session is new.** Then it generates an id, and that id is all that stands between a visitor and somebody else's session, so it has to be one that can't be guessed. `crypto.randomUUID()` is fine. With an id, `save` writes over what's there. Bartok only passes an id that `load` has found, so a client can't choose its own: A cookie with a made-up id gets a new session under a new id.

**`maxAge` is in milliseconds here**, though the option of `session()` is in seconds. It counts from now.

**`destroy` deletes a session**, when the handler called `ctx.session.destroy()`. It's also called after `ctx.session.regenerate()`, with the old id, once the data is saved under a new one.

Every method also gets the context as its last argument. A store doesn't need it when it has its database from the start, as this one does. On Cloudflare a database is a binding that comes with each request, and a store for one would take it from there.

Two things are left to you. Rows that expired stay in the table until something deletes them, so run a `DELETE FROM sessions WHERE expires < ?` now and then. And what goes through `JSON.stringify` comes back as JSON: A `Date` in the session is a string after the first request.

## A cache store

A cache store is `getItem`, `setItem`, and `removeItem`, which are the names that the Web Storage API and [unstorage](https://unstorage.unjs.io) use:

```ts
import { DatabaseSync } from "node:sqlite";
import { bartok, json } from "bartokjs";
import {
  cache,
  decodeCached,
  encodeCached,
  type CacheStore,
} from "bartokjs/cache";
import { countLinks } from "./links.ts";

export function sqliteCacheStore(db: DatabaseSync): CacheStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY,
      value BLOB NOT NULL,
      expires INTEGER NOT NULL
    )
  `);

  const select = db.prepare(
    "SELECT value FROM cache WHERE key = ? AND expires > ?",
  );
  const upsert = db.prepare(`
    INSERT INTO cache (key, value, expires) VALUES (?, ?, ?)
    ON CONFLICT (key) DO UPDATE
    SET value = excluded.value, expires = excluded.expires
  `);
  const remove = db.prepare("DELETE FROM cache WHERE key = ?");

  return {
    getItem(key) {
      const row = select.get(key, Date.now());
      return row ? decodeCached(row.value as Uint8Array) : null;
    },
    setItem(key, value, ttl) {
      upsert.run(key, encodeCached(value), Date.now() + ttl);
    },
    removeItem(key) {
      remove.run(key);
    },
  };
}

const db = new DatabaseSync("app.db");
const storage = sqliteCacheStore(db);

const app = bartok()
  .use(cache({ storage, ttl: 60 }))
  .get("/stats", async () => json({ links: await countLinks() }));
```

It looks like the session store, and it's allowed to be sloppier. The `ttl`, in milliseconds, is how long the value should be kept at least. A store may drop a value sooner, and then the cache computes it again. It may also keep it longer, because what the cache stores has its own expiry time in it. So a store that has no expiry of its own still works, as long as something keeps it from growing forever.

**An entry isn't always JSON.** `cache()` stores a response, and the body of a response can be bytes. `encodeCached()` writes an entry as bytes: its JSON, followed by the body as it is. `decodeCached()` reads it back with the body in its place. A store that only keeps strings uses `stringifyCached()` and `parseCached()`, which write a body after the JSON as text, or in Base64 when it isn't text. A store that can hold an object as it is needs none of the four.

**A store has no option for the format.** A store can't tell a response from a value, so its format has to keep both. A caller that wants a value stored another way passes `serialization` to [`computeCached()`](../reference/cache.md#serializing-a-value), and the store gets the string or the bytes that the caller made. The four functions store those as they are too. They don't look for bytes anywhere else in a value.

**`removeItem` is optional.** A store that can't remove leaves it out.

The same store works for [`computeCached()`](../guide/caching.md#caching-a-value).

## A rate limit store

A rate limit store has one method that matters. `hit` counts and answers in one step:

```ts
import { DatabaseSync } from "node:sqlite";
import { bartok, text } from "bartokjs";
import {
  rateLimit,
  slidingWindow,
  type RateLimitStore,
} from "bartokjs/rate-limit";

export function sqliteRateLimitStore(db: DatabaseSync): RateLimitStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hits (
      key TEXT NOT NULL,
      window INTEGER NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (key, window)
    )
  `);

  const select = db.prepare(
    "SELECT count FROM hits WHERE key = ? AND window = ?",
  );
  const add = db.prepare(`
    INSERT INTO hits (key, window, count) VALUES (?, ?, ?)
    ON CONFLICT (key, window) DO UPDATE SET count = count + excluded.count
  `);
  const remove = db.prepare("DELETE FROM hits WHERE key = ?");

  const counted = (key: string, window: number) =>
    (select.get(key, window)?.count as number | undefined) ?? 0;

  return {
    hit(key, hit) {
      const length = hit.window * 1000;
      const now = Date.now();
      const window = Math.floor(now / length);

      db.exec("BEGIN IMMEDIATE");
      try {
        const answer = slidingWindow(
          counted(key, window - 1),
          counted(key, window),
          (now - window * length) / length,
          hit,
        );
        if (answer.allowed && hit.cost > 0) add.run(key, window, hit.cost);
        db.exec("COMMIT");
        return answer;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    reset(key) {
      remove.run(key);
    },
  };
}

const db = new DatabaseSync("app.db", { timeout: 5000 });
const storage = sqliteRateLimitStore(db);

const app = bartok()
  .use(rateLimit({ storage, limit: 100, window: 60 }))
  .get("/links", () => text("All your links"));
```

**Why one method and not a `get` and a `set`?** Because two requests that arrive together would both read 99, both pass, and both write 100. Whatever the store does, reading the count and adding to it has to be one step for everybody who shares the store. Here it's a transaction, and `BEGIN IMMEDIATE` takes the lock for writing before anything is read. Another process waits for it, for as long as the `timeout` that the database was opened with.

That's also what rules some databases out. One that's eventually consistent, like Workers KV, lets more through than the limit, and nothing will tell you.

**`hit` is given the rule** (`limit`, and `window` in seconds) **and a `cost`.** It returns four things: `allowed`, how much is `remaining`, and `retryAfter` and `reset`, in seconds. How it counts is the store's own business. This one counts in fixed windows and lets `slidingWindow()` do the arithmetic, as Bartok's own stores do: Give it the counts of the last window and this one, and how far into this one we are, and it returns the whole result. A store with another algorithm, a token bucket for example, builds the result itself.

**What's refused isn't counted.** A client that keeps sending requests while it's over the limit doesn't push its own reset further away. And a `cost` of `0` counts nothing, and reports whether one more would pass. That's what `check()` of a [limiter](../guide/timeouts-and-rate-limits.md#things-that-arent-a-request) calls.

**`reset` is optional**, like `removeItem` of a cache store.

The key is the client with the name of its limit before it, and one key is always used with the same window. So the key and the number of the window are all that a row needs. Old rows are yours to delete here too.

## A file storage

The storage that [`parseFormData()`](../guide/files.md#files-that-dont-fit-in-memory) puts uploads in is the largest of the four, and with the disk and S3 in the box, you'll need one of your own least often. It has four methods:

- **`store(content, info)`** takes a stream of chunks, and stores it as a temporary file under a key that the storage generates. When the stream fails halfway, it removes what it stored and throws what the stream threw.
- **`get(key)`** returns a file that was kept. It returns nothing for a temporary file or for a key that the storage didn't generate, which is what makes it safe to take a key from a URL.
- **`remove(key)`** removes a file that was kept. A key that names nothing isn't an error.
- **`sweep(olderThan)`** removes the temporary files that are older than that, and returns how many there were.

What ties them together is that **a file is temporary until `keep()` is called on it**, and that this is a fact in the storage and not in your program. A process that dies between storing a file and keeping it leaves a file that nobody knows about, and `sweep` can only find it if the storage itself can tell the two kinds apart. The disk storage does it with a directory for each kind.

Both `store` and `get` return a `StoredFile`, which you make from what the storage knows without reading the file (its key, name, type, and size) and from a few functions: `open(start, end)` to read a range of the content, `keep()` to make it stay, and `remove()`. The content isn't read until somebody asks for it.

[`storedFile()`](../reference/forms.md#sending-a-stored-file) sends such a file in a response, and it compares a client's cached copy by the file's `lastModified`. Pass the time that the storage recorded. Without it, a `StoredFile` has the current time, so the file looks changed on every request and no client ever gets a 304. If the storage has an entity tag for the file, as S3 does, pass it as `etag`.

`memoryStorage()`, in `packages/bartokjs/src/multipart/memory-storage.ts`, is the whole contract in a hundred lines. Start from there.

## Running Bartok's checks on your store

Bartok tests its own rate limit stores and file storages with a set of checks, and they're in the package for yours, in `bartokjs/store-checks`. Each check is a function with a name. It needs no test runner, and it throws an `AssertionError` of `node:assert` when the store doesn't do what it should. Here they are as Vitest tests for the rate limit store above:

```ts
import { DatabaseSync } from "node:sqlite";
import { rateLimitStoreChecks } from "bartokjs/store-checks";
import { test } from "vitest";
import { sqliteRateLimitStore } from "./rate-limit-store.ts";

const checks = rateLimitStoreChecks({
  make: () => sqliteRateLimitStore(new DatabaseSync(":memory:")),
});

for (const [name, check] of Object.entries(checks)) {
  test.concurrent(name, check, 20_000);
}
```

`make` returns a store that has counted nothing, and every check calls it for a store of its own. A rate limit store counts by the clock, so the checks have to wait for it. They use windows of one second and take a few seconds each, which is why they run concurrently here. With a shared database, that only works if `make` gives every store its own keys, with a prefix for example.

If your store reads `Date.now()`, as the one above does, the test can move the clock, and the checks finish at once. Give them `goTo` and `forward`:

```ts
import { DatabaseSync } from "node:sqlite";
import { rateLimitStoreChecks } from "bartokjs/store-checks";
import { afterEach, beforeEach, test, vi } from "vitest";
import { sqliteRateLimitStore } from "./rate-limit-store.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const checks = rateLimitStoreChecks({
  make: () => sqliteRateLimitStore(new DatabaseSync(":memory:")),
  // To `seconds` after the start of the next window
  async goTo(window, seconds) {
    const length = window * 1000;
    const next = (Math.floor(Date.now() / length) + 1) * length;
    vi.setSystemTime(next + seconds * 1000);
  },
  async forward(seconds) {
    vi.setSystemTime(Date.now() + seconds * 1000);
  },
});

for (const [name, check] of Object.entries(checks)) test(name, check);
```

The checks are for a store that counts the way Bartok's own stores do: in windows that start at multiples of their length, with `slidingWindow()` for the arithmetic. A token bucket lets other requests through than they expect, and fails them.

`fileStorageChecks` does the same for a [file storage](#a-file-storage). It takes a function that makes an empty storage and says how to count its files. This is the storage in memory, which passes:

```ts
import { memoryStorage } from "bartokjs/forms";
import { fileStorageChecks } from "bartokjs/store-checks";
import { test } from "vitest";

const checks = fileStorageChecks(async () => {
  const storage = memoryStorage();
  return {
    storage,
    temporary: async () => storage.temporary.size,
    kept: async () => storage.kept.size,
  };
});

for (const [name, check] of Object.entries(checks)) test(name, check);
```

`temporary` and `kept` return how many files of each kind the storage has right now, counted where the files are and not through the storage. That's how a check knows that a failed upload left nothing behind. Two options describe the storage: `largeSize` is a size in bytes that's more than the storage takes in one piece (300,000 unless you say otherwise), and `coarseClock: true` is for one that only knows the age of a file in whole seconds.

There are no checks like these for a session store or a cache store.

## Good to know

- **Take the client as an argument.** All three stores above are given their database. Whoever uses the store decides how it connects and when it closes, and a test can give it a database in memory.
- **Synchronous is fine.** `node:sqlite` returns its results without a promise, and so do these stores. Bartok doesn't make a promise where a store didn't.
- **Throw when the store can't be reached.** The cache then runs the handler as if nothing was cached, and the rate limiter lets the request pass. Both report the error. A session can't do without its store, so there the request fails with a 500.
- **Test the store through what uses it, too**: an app with `session()` or `rateLimit()` and a few requests. [Testing](../guide/testing.md) shows the pattern. For a rate limit store, also test it from two processes at once, since that's the one thing that neither a single test nor the checks show.
