# A proxy

`proxy()` gives an app that hands its requests to another server and answers with what that server answers: for a service that the app stands in front of, and for an old server whose routes are moved over one at a time.

```ts
import { bartok, text } from "bartokjs";
import { proxy } from "bartokjs/proxy";

const app = bartok()
  .get("/", () => text("Hello"))
  // `/api/users?page=2` is asked of the other as `/v2/users?page=2`.
  .use("/api", proxy("http://127.0.0.1:4000/v2"));
```

- **It is shaped as a [mount](mounting-a-fetch-handler.md) is**: an app with one route, for every method and every path under the place where it is used. The hooks before the `use` run for it, a more exact route of the using app is asked first, and without a prefix it is given what no other route takes. `stripPrefix: false` asks the other server for the whole path, and `handler` of what it returns is the handler for a route of an ordinary app.
- **What the client sent is passed on**: the method, the path that the request was routed by, the query string, the body as it comes, and the headers, the cookies and the `authorization` among them. So it is for a server of your own. `headers` in the options are added, and come over those of the request: a string is sent in the place of the request's, `null` takes the header out, and `undefined` leaves the request's own. They are an object, or a function that is called for each request with the context and returns one, for a header that the request decides (`(ctx) => ({ "x-user": ctx.user?.id ?? null })`, with what it reads of the context as the type parameter, `proxy<BaseContext & { user?: User }>(…)`). A header that the other server believes is set or taken out for every request, since one that is not named is the client's.
- **Not passed on** is what is said to the next server alone (`connection` and what it names, `transfer-encoding`, `upgrade` and the like), in either direction, and `host`, which is the other server's own.
- **The other server is told who asked**, in `x-forwarded-for`, `x-forwarded-host` and `x-forwarded-proto`. They are what the request says of itself (`remoteAddress`, `rawHost`, `scheme`), so behind a proxy that the server [was told of](a-server.md#behind-a-proxy) they name the client. What the client sent under those names is not passed on. With `forwarded: false` nothing is set, and the client's are passed as any other header.
- **What comes back** is the status, the headers and the body as it comes, every `Set-Cookie` by itself. A redirect goes to the client and is not followed. Nothing is rewritten: a `Location` and the domain of a cookie are the other server's. A hook after it can set a header of the answer, as of any other.
- **A body that the other server compressed goes to the client as it is** on Node, which is asked through `node:http` and not through `fetch`, and on Bun. On Deno and in a worker `fetch` decodes it: the answer then no longer says `Content-Encoding` and the length of what was encoded, and the other server is asked for what the runtime can decode, whatever the client takes. What stands in front of a worker compresses it again for a client that takes that (seen in workerd behind Miniflare, which does there what Cloudflare's edge does).
- **A server that cannot be reached**, or that breaks before it answers, is an empty 502. With `timeout` (in milliseconds) one that does not begin its answer in time is an empty 504; a body that has begun may take as long as it likes. Both are reported, unless `onError` in the options answers in their place. One that breaks in the middle of its body breaks the client's, which Bun prints by itself.
- **Which way it asks is chosen by the conditions of the package**, as for `bartokjs/serve`, and by nothing at run time: `bun` has Bun's, `node` has Node's, and everything else the proxy of `fetch`, with nothing in it that names a module of Node, so what is bundled for a worker or compiled for Fastly Compute has nothing to look for. `deno`, `workerd`, `fastly` and `edge-light` are named before `node`, for what says both. A tool that resolves as Node does and runs on another runtime (Vite on Bun, with what it leaves outside the bundle, unless it is told `bun`) is given Node's file, and asks through the `node:http` of that runtime.
- **`fetch` in the options** asks the other server in place of the means of the runtime: the `fetch` of a binding to another worker, one that names a backend of Fastly Compute, or one of a test.
- **WebSockets are not passed on**: such a request reaches the other server without its `Upgrade`. On Node, `http-proxy-middleware` is a [middleware](adapters.md#middleware-of-node-around-the-app) that does.

Run by the tests on Node, Bun and Deno, in workerd, and in Viceroy for Fastly Compute; against a server with TLS by hand, on Node.
