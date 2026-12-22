# Cookies

`cookie()` adds `ctx.cookie` to the routes after it. It's a cookie jar for the request: The cookies that you set or delete on it are sent as the response's `Set-Cookie` headers.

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

- **Reading.** `get(name)` returns the value or `null`, and `getAll()` returns every cookie as an object. The `Cookie` header is parsed the first time that one of them is called. Its cookies are separated by `;`, with or without a space after it, and a name or a value with invalid percent-encoding is returned as it was sent. Both methods also see what was set or deleted on the jar since then. For them, a cookie that was set with a `maxAge` of zero or less, or with an `expires` in the past, is a deleted cookie.
- **Writing.** `set(name, value, attributes?)` and `delete(name, attributes?)`. To delete a cookie that was set with a `domain` or a `path`, pass the same `domain` or `path`. Both attributes are written unescaped. So a `domain` or a `path` with a `;` or a control character in it is rejected with a `TypeError`, because it would add another attribute to the cookie. A `maxAge` that isn't an integer and an `expires` that isn't a valid date are rejected too, because a browser would ignore such an attribute.
- **The defaults are the secure ones:** `path: "/"`, `sameSite: "lax"`, `secure: true`, `httpOnly: true`. `cookie(defaults)` changes them for every cookie of the jar, and `set` changes them for one cookie. An attribute that's given as `undefined` keeps its default.
- **Rejected combinations,** with a `TypeError`: `sameSite: "none"` with `secure: false`, and `expires` together with `maxAge`.
- **Name prefixes are enforced.** A cookie named `__Secure-…`, `__Host-…`, `__Http-…`, or `__Host-Http-…` gets the attributes that its prefix requires, whatever the case of the prefix's letters (a browser applies the rules of `__Host-x` to `__host-x` too). If you give an attribute that contradicts the prefix, `set` throws.
- **A jar lasts for one run of the hooks.** When a route returns `NO_MATCH` or a rewrite, the cookies that it had set are dropped, and the route that the request continues with gets its own jar.
