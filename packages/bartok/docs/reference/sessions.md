# Sessions

`session()` gives the routes after it `ctx.session`: data that is kept between the requests of one client, in a store, and found again by a cookie. It needs `cookie()` before it.

```ts
import { bartok, cookie, text } from "bartokjs";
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

- **`ctx.session.data`** is what the session keeps. It can be changed in place or replaced. It is saved after the handler when it is no longer what it was before it, which is seen by comparing what `JSON.stringify` makes of it (`hash` names another way). A session that nothing was put in is not saved and sets no cookie, so a visitor who only reads gets none.
- **Its type** is that of `defaultData`, or the type parameter of `session<Data>()`. It is a claim: what a store gives back is not checked against it, so the data of a store that a client can write (`SimpleCookieStore`) has to be checked by its `parse`.
- **`defaultData`** is what a session starts with: a value, of which each session gets a copy one level deep, or a function of the context that gives it, which may be asynchronous. What a function gave is saved though nothing changed it.
- **`maxAge`** is for how many seconds a session is kept after it was last saved, in the store and by the browser. It is 300 unless you say. Reading a session does not make it last longer.
- **`ctx.session.regenerate()`** has the session saved under a new id, and what the old id kept forgotten. Call it when what the session may do changes, as when a user logs in, so that an id that somebody else knew before is worth nothing after.
- **`ctx.session.destroy()`** has the session forgotten and its cookie deleted.
- **`isFresh`** says that the session was made for this request: the client sent no cookie, or one that the store did not know, or one whose time was over.
- **The cookie** is named `session` (`cookieName`) and has the attributes of the jar, which are the safe ones. `cookieAttributes` changes them for this one.

The stores:

| Store                      | Where the data is                                                    |                                                                                                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SignedCookieStore`        | In the cookie, signed.                                               | The client can read it and cannot change it.                                                                                                                                                                               |
| `EncryptedCookieStore`     | In the cookie, encrypted.                                            | The client can neither read nor change it.                                                                                                                                                                                 |
| `SimpleCookieStore`        | In the cookie, as it is.                                             | The client can read and change it: for a language or a colour scheme, never for who the user is.                                                                                                                           |
| `RedisSessionStore`        | In Redis or Valkey, under an id that is in the cookie.               | `getClient(ctx)` gives the client: ioredis, iovalkey, or node-redis from version 4.                                                                                                                                        |
| `KvSessionStore`           | In Cloudflare Workers KV, or what has its `get`, `put` and `delete`. | `getStore(ctx)` gives the namespace, which on Workers is a binding of the `env`. The store's type argument is the context that it reads, which `session()` then needs of the app. KV keeps nothing for less than a minute. |
| `UnsafeMemorySessionStore` | In the memory of the process.                                        | For development and tests: it is lost with the process, not shared between processes, and keeps what a client that never comes back left in it.                                                                            |

A session in a cookie cannot be taken back: a cookie that somebody copied is good until its time is over, whatever `destroy()` did to the browser's own. So such sessions are for a short `maxAge`, and a cookie holds about 4 KB with its name and attributes. The two stores with keys take several: the first signs or encrypts, and all of them are tried when a cookie is read, so a key is changed by putting the new one first and leaving the old one for as long as its cookies are good. `generateKey()` makes a random key and `exportKey()` writes it as text for `generateKeysFromBase64()`. `SignedCookieStore.generateKeysFromSecrets()` makes keys of secrets that are text, and refuses one of fewer than 32 characters, or one that is not there: its promise is rejected with a `TypeError`.

A store of your own is an object with `load(id, ctx)`, `save(id, data, maxAge, ctx)` and `destroy(id, ctx)`: `save` is given `null` for a session that has no id yet, and gives back the id that the data is under.
