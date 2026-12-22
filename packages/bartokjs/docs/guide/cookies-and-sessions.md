# Cookies, sessions, and signing in

In Express, this starts with `cookie-parser` and `express-session`, and continues with a search for which cookie options are the safe ones. A cookie that you set with `res.cookie("name", "value")` can be read by any script on the page and is sent over plain HTTP, and it's the same with Hono's `setCookie` and Elysia's `cookie`. You have to know which options to set. In Bartok, cookies and sessions come in the box, and **the safe options are the defaults**.

## Cookies

`cookie()` gives the routes after it a `ctx.cookie` to read and write cookies with:

```ts
import { bartok, text } from "bartokjs";
import { cookie } from "bartokjs/cookie";

const app = bartok()
  .use(cookie())
  .get("/", (ctx) => {
    const visits = Number(ctx.cookie.get("visits") ?? 0) + 1;
    ctx.cookie.set("visits", String(visits), { maxAge: 86400 });

    return text(`Visit ${visits}`);
  });
```

`get` returns the value or `null`, `set` takes a name, a value, and attributes, and `delete` removes one. The header that the example sends looks like this:

```
Set-Cookie: visits=1; Path=/; Secure; SameSite=lax; Max-Age=86400; HttpOnly
```

We only set the `maxAge`. The other three are the defaults:

- **`httpOnly`** keeps the cookie away from JavaScript, so a script that got into your page can't steal it.
- **`secure`** keeps it off plain HTTP. Chrome and Firefox make an exception for `http://localhost`, so you'll rarely notice it in development.
- **`sameSite: "lax"`** keeps it out of requests that another site makes, except when the user follows a link to yours. [Security](security.md) explains why.

You can change them for one cookie, in `set`, or for all of them, as in `cookie({ sameSite: "strict" })`. A combination that browsers refuse, like `sameSite: "none"` without `secure`, throws instead of failing silently in the browser.

## Sessions

A cookie is good for a value that the browser may know. For what it shouldn't know or change, like who the user is, you want a session: The data stays on the server, and the cookie only has the ID of the session. `session()` needs `cookie()` before it, and gives you `ctx.session`:

```ts
import { bartok, text } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { session, UnsafeMemorySessionStore } from "bartokjs/session";

const app = bartok()
  .use(cookie())
  .use(
    session({
      store: new UnsafeMemorySessionStore(),
      defaultData: { visits: 0 },
      maxAge: 86400,
    }),
  )
  .get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
```

`ctx.session.data` is what the session holds, and it has the type of `defaultData`. Change it in place or replace it. Bartok saves it after your handler, and only if it changed. A visitor whose session was never written to doesn't get a cookie at all.

`maxAge` is in seconds, and it counts from the last time the session was saved. The default is five minutes, which is short on purpose. You'll want to set it.

### Where the data is kept

That depends on the store. The one in the example is called unsafe because it keeps everything in the memory of the process, where a restart loses it and a second server can't see it. It's for development and for tests. These are the ones for production:

| Store                  | Where the data is               | Good to know                                    |
| ---------------------- | ------------------------------- | ----------------------------------------------- |
| `RedisSessionStore`    | In Redis or Valkey              | Works with ioredis, iovalkey, and node-redis    |
| `KvSessionStore`       | In Cloudflare Workers KV        | Or anything with its `get`, `put`, and `delete` |
| `SignedCookieStore`    | In the cookie itself, signed    | The user can read it, but can't change it       |
| `EncryptedCookieStore` | In the cookie itself, encrypted | The user can neither read nor change it         |

The two cookie stores need no database, which is tempting. They have a price, though: **A session in a cookie can't be revoked.** If somebody copies the cookie, it works until it expires, whatever you do on the server. So keep their `maxAge` short, and remember that a cookie holds about 4 KB.

### A session in a cookie

The cookie stores need keys, and you make them when the app starts. The signed one takes a secret from your environment:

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
      maxAge: 3600,
    }),
  )
  .get("/", (ctx) => text(`Visit ${++ctx.session.data.visits}`));
```

A short secret can be found by brute force, and whoever has it can sign a session of their own. So a secret of fewer than 32 characters is refused when the app starts, and so is one that's missing from the environment. Use a long random one, like what `openssl rand -base64 32` prints.

`EncryptedCookieStore` wants a real key and not a secret. `EncryptedCookieStore.generateKey()` makes one, `exportKey()` writes it as text that you can keep in your environment, and `generateKeysFromBase64()` reads that text when the app starts.

Both take a list, which is how you change a key without signing everybody out. The first key writes the cookies, and all of them are tried when one is read. So put the new key first, and take the old one away when its cookies have expired.

A store of your own is an object with three functions: `load`, `save`, and `destroy`. [Writing a store](../extending/writing-a-store.md#a-session-store) has one for a SQL database.

## Signing in

With a session, signing in is a route that checks a password and stores who the user is in the session:

```ts
import { bartok, empty, parseJson, text } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { session, UnsafeMemorySessionStore } from "bartokjs/session";
import { z } from "zod";
import { checkPassword } from "./users.ts";

const Login = z.object({ name: z.string(), password: z.string() });

const app = bartok()
  .use(cookie())
  .use(
    session<{ userName: string | null }>({
      store: new UnsafeMemorySessionStore(),
      defaultData: { userName: null },
      maxAge: 7 * 86400,
    }),
  )
  .post("/login", parseJson(Login), async (ctx) => {
    const user = await checkPassword(ctx.body.name, ctx.body.password);
    if (!user) return empty({ status: 401 });

    ctx.session.regenerate();
    ctx.session.data.userName = user.name;
    return empty();
  })
  .post("/logout", (ctx) => {
    ctx.session.destroy();
    return empty();
  })
  .derive(
    "userName",
    (ctx) => ctx.session.data.userName ?? empty({ status: 401 }),
  )
  .get("/me", (ctx) => text(`Hello, ${ctx.userName}`));
```

Two lines in there are easy to forget:

- **`regenerate()`** moves the session to a new ID when the user signs in. Without it, somebody who managed to plant a session ID in the user's browser beforehand would be signed in along with them. Call it whenever what a session is allowed to do changes.
- **`destroy()`** deletes the session and its cookie when they sign out.

The `derive` at the end is the guard. The routes after it have a `ctx.userName` that's a string, and the ones before it are open, which is how `/login` can be reached at all. [Context and types](context-and-types.md#narrowing-with-refine) explains why a guard should work that way.

What this example doesn't do is the hard part: storing passwords, resetting them, confirming an email address, signing in with Google. Bartok has nothing for those, and you probably shouldn't write them yourself. A library like Better Auth does all of it, and it's a handler of the Fetch API, so you can [mount it](../recipes/mounting-a-fetch-handler.md) in your app.

## Tokens, for clients that aren't browsers

A script or a mobile app doesn't keep cookies. It sends a token in a header. There's no helper for that, because it's just a guard: Read the header, find out whose token it is, and put that user in the context.

```ts
import { bartok, chain, empty, text } from "bartokjs";
import { findUserByToken } from "./users.ts";

const withToken = chain().derive("user", async (ctx) => {
  const header = ctx.request.headers.get("authorization") ?? "";
  const token = /^Bearer +([^ ]+)$/i.exec(header)?.[1];
  const user = token ? await findUserByToken(token) : null;

  return (
    user ?? empty({ status: 401, headers: { "www-authenticate": "Bearer" } })
  );
});

const app = bartok()
  .use(withToken)
  .get("/me", (ctx) => text(`Hello, ${ctx.user.name}`));
```

A 401 should say how to sign in, and `WWW-Authenticate: Bearer` does that.

Some advice that isn't about Bartok, but about tokens:

- **Store a hash of the token, not the token.** Look it up by its SHA-256. Then a copy of your table doesn't give anybody a working token.
- **A JWT is verified, not looked up.** Use a library like [jose](https://github.com/panva/jose) in the same kind of guard, and always check the issuer and the audience. Otherwise a token that was made for another service passes.

## Summary

1. `cookie()` gives you `ctx.cookie`. Cookies are `HttpOnly`, `Secure`, and `SameSite=Lax` unless you say otherwise.
2. `session()` gives you `ctx.session.data`, typed, and saved only when it changes.
3. The store decides where sessions live. A session in a cookie can't be revoked.
4. Call `regenerate()` when a user signs in, and `destroy()` when they sign out.
5. A token is checked by a guard that puts its owner in the context.
