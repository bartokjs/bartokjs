# Tokens

A client that is no browser says who it is with a token in a header. There is no helper for it: a [guard](hooks.md#guards) checks the token and puts the client in the context.

```ts
import { bartok, chain, fail, json } from "bartokjs";

/** After it, `ctx.client` is the client of the token. */
const withToken = chain().derive("client", async (ctx) => {
  const said = ctx.request.headers.get("authorization") ?? "";
  const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
  const client = token && (await db.clientByTokenHash(await sha256(token)));

  return (
    client ||
    fail(ctx, "unauthorized", 401, undefined, {
      "www-authenticate": "Bearer",
    })
  );
});

const api = bartok()
  .use(withToken)
  .get("/notes", (ctx) => json(db.notesOf(ctx.client.id)));
```

- **Keep the hash, not the token.** The database has `sha256(token)` and the token is looked up by it. A copy of the table then gives nobody a token, and nothing is compared byte by byte, so there is nothing to time. A fast hash is right for a token that is long and random (32 bytes of `crypto.getRandomValues()`), unlike for a password.

  ```ts
  async function sha256(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return btoa(String.fromCharCode(...new Uint8Array(digest)));
  }
  ```

- **The 401 says how to ask**, with `WWW-Authenticate: Bearer`. If your [error map](errors.md) has an entry for `unauthorized`, that entry's response is the answer and sets the header itself.
- **An API key in its own header** is the same guard reading `x-api-key`, with no scheme to parse.
- **What a token may do** is a second guard after this one, answering 403: `fail(ctx, "forbidden", 403)` when `ctx.client.scopes` lacks what the routes need.
- **Put it before the cache and the rate limiter.** Then [a limit](a-rate-limit.md) can count by client: `rateLimit<BaseContext & { client: Client }>({ …, key: (ctx) => ctx.client.id })`.
- **A JWT is verified, not looked up.** With [jose](https://github.com/panva/jose):

  ```ts
  import { createRemoteJWKSet, jwtVerify } from "jose";

  const keys = createRemoteJWKSet(
    new URL("https://issuer.example/.well-known/jwks.json"),
  );

  const withJwt = chain().derive("claims", async (ctx) => {
    const said = ctx.request.headers.get("authorization") ?? "";
    const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
    if (token) {
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer: "https://issuer.example",
          audience: "notes",
        });
        return payload;
      } catch {
        // Not ours, or no longer good.
      }
    }

    return fail(ctx, "unauthorized", 401, undefined, {
      "www-authenticate": "Bearer",
    });
  });
  ```

- **Always name the issuer and the audience**, or a token made for another service passes.
- **[The typed client](the-typed-client.md) sends it** with its `headers` option, and [a test](testing.md) gives a fake client with `decorate("client", …)`.
- **Issuing tokens and signing users in is a library's work**: Better Auth is mounted as [Mounting a Fetch handler](mounting-a-fetch-handler.md) shows.
