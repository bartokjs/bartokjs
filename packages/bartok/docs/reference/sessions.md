# Sessions

`session()` adds `ctx.session` to the routes after it. A session is data that's kept between the requests of one client: The data is in a store, and a cookie identifies it. `session()` requires `cookie()` before it.

```ts
import { bartok, text } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { session, SignedCookieStore } from "bartokjs/session";

const keys = await SignedCookieStore.generateKeysFromSecrets([
  process.env.SESSION_SECRET!,
]);

const app = bartok()
  .use(cookie())
  .use(
    session({
      store: new SignedCookieStore(keys),
      defaultData: { visits: 0 },
      maxAge: 86400,
    }),
  )
  .get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
```

- **`ctx.session.data`** is the session's data. You can change it in place or replace it. It's saved after the handler if it changed. A change is detected by comparing the output of `JSON.stringify` before and after the handler (the `hash` option sets another function for that). A session that nothing was written to isn't saved and sets no cookie, so a visitor who only reads doesn't get one.
- **Its type** is the type of `defaultData`, or the type parameter of `session<Data>()`. The type is a claim: The data that a store returns isn't checked against it. So the data of a store that a client can write to (`SimpleCookieStore`) has to be validated by the store's `parse` function.
- **`defaultData`** is a session's initial data. It's either a value, which each session gets a shallow copy of, or a function of the context that returns the data, which can be asynchronous. Data that a function returned is saved even if nothing changed it.
- **`maxAge`** is the number of seconds that a session is kept after it was last saved, both in the store and by the browser. The default is 300. Reading a session doesn't extend its lifetime.
- **`ctx.session.regenerate()`** saves the session under a new ID, and deletes what was stored under the old one. Call it when the session's privileges change, for example when a user logs in, so that an ID that somebody else knew before is worthless afterwards.
- **`ctx.session.destroy()`** deletes the session and its cookie.
- **`isFresh`** is `true` when the session was created for this request: The client sent no cookie, or a cookie that the store didn't know, or one that had expired.
- **The cookie** is named `session` (`cookieName`), and it has the cookie jar's attributes, which are the secure defaults. `cookieAttributes` changes them for this cookie.

The stores:

| Store                      | Where the data is                                                                         |                                                                                                                                                                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SignedCookieStore`        | In the cookie, signed.                                                                    | The client can read it, but can't change it.                                                                                                                                                                                                            |
| `EncryptedCookieStore`     | In the cookie, encrypted.                                                                 | The client can neither read nor change it.                                                                                                                                                                                                              |
| `SimpleCookieStore`        | In the cookie, unprotected.                                                               | The client can read and change it. Use it for a language or a color scheme, never for the user's identity.                                                                                                                                              |
| `RedisSessionStore`        | In Redis or Valkey, under an ID that's in the cookie.                                     | `getClient(ctx)` returns the client: ioredis, iovalkey, or node-redis from version 4 on.                                                                                                                                                                |
| `KvSessionStore`           | In Cloudflare Workers KV, or in anything that has its `get`, `put`, and `delete` methods. | `getStore(ctx)` returns the namespace, which is a binding in `env` on Workers. The store's type argument is the context that the store reads, and `session()` then requires that context from the app. KV doesn't keep anything for less than a minute. |
| `UnsafeMemorySessionStore` | In the process's memory.                                                                  | For development and tests. The sessions are lost when the process exits, they aren't shared between processes, and the session of a client that never comes back is never removed.                                                                      |

A session in a cookie can't be revoked: A cookie that somebody copied stays valid until it expires, whatever `destroy()` did to the browser's own copy. So use a short `maxAge` for such sessions. A cookie also only holds about 4 KB, including its name and attributes.

The two stores with keys accept several keys. The first key signs or encrypts, and all of them are tried when a cookie is read. So you rotate a key by putting the new one first, and keeping the old one for as long as its cookies are valid. `generateKey()` creates a random key, and `exportKey()` writes it as text for `generateKeysFromBase64()`. `SignedCookieStore.generateKeysFromSecrets()` creates keys from secrets that are strings. It refuses a secret that's shorter than 32 characters, or one that's missing: Its promise is rejected with a `TypeError`.

To write your own store, create an object with `load(id, ctx)`, `save(id, data, maxAge, ctx)`, and `destroy(id, ctx)`. `save` receives `null` as the ID of a session that has no ID yet, and it returns the ID that the data is stored under.
