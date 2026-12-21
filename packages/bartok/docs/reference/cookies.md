# Cookies

`cookie()` gives the routes after it `ctx.cookie`, a jar for the request. What is set or deleted on it is sent as `Set-Cookie` headers of the response.

```ts
import { bartok, cookie, text } from "bartokjs";

const app = bartok()
  .use(cookie())
  .get("/", (ctx) => {
    const visits = Number(ctx.cookie.get("visits") ?? 0) + 1;
    ctx.cookie.set("visits", String(visits), { maxAge: 86400 });
    return text(`Visit ${visits}`);
  });
```

- **Reading.** `get(name)` gives the value or `null`, and `getAll()` gives every cookie as an object. The `Cookie` header is parsed the first time one of them is called: its cookies are parted by `;`, with a blank after it or without, and a name or a value that is not percent-encoded well is given as it came. Both see what was set or deleted on the jar since, and a cookie that was set with a `maxAge` of zero or less, or with an `expires` that is past, is a deleted one for them.
- **Writing.** `set(name, value, attributes?)` and `delete(name, attributes?)`. A cookie that was set with a `domain` or a `path` is deleted with the same ones. Both are written as they are, so one with a `;` or a control character in it is refused with a `TypeError`: it would carry another attribute. So is a `maxAge` that is not a whole number and an `expires` that is not a date, which a browser would take for no attribute at all.
- **The defaults are the safe ones:** `path: "/"`, `sameSite: "lax"`, `secure: true`, `httpOnly: true`. `cookie(defaults)` changes them for every cookie of the jar, and `set` for one. An attribute that is given as `undefined` keeps its default.
- **What is refused,** with a `TypeError`: `sameSite: "none"` with `secure: false`, and `expires` together with `maxAge`.
- **Name prefixes are enforced.** A cookie named `__Secure-…`, `__Host-…`, `__Http-…` or `__Host-Http-…` gets the attributes that its prefix demands, whatever the case of the prefix's letters (a browser holds `__host-x` to what `__Host-x` is). Where you gave one that contradicts the prefix, `set` throws.
- **The jar is for one run of the hooks.** When a route returns `NO_MATCH` or a rewrite, what it had set is dropped, and the route that the request goes on to gets a jar of its own.
