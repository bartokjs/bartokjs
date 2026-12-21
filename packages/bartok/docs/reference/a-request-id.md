# A request ID

`requestId()` gives every request an ID, as `ctx.requestId`: one that the request came with, from a proxy or a platform, or one that is made up. It is for telling the lines of one request apart in a log, and for handing on to what the request asks in turn.

```ts
import { bartok, text } from "bartokjs";
import { requestId } from "bartokjs/request-id";

const app = bartok()
  .use(requestId({ from: "cf-ray" }))
  .get("/", (ctx) => text(ctx.requestId));
```

- **Made up**, where nothing else is said: `crypto.randomUUID()`, or what `generate` returns, which is given the context.
- **Used again**, with `from`: the name of a header (`cf-ray` behind Cloudflare, `x-request-id` behind many proxies), or a list of names, of which the first that the request has counts. A request that has none gets one that is made up.
- **A header is the client's text**, unless a proxy that every request comes through writes it. So it is cut at 128 characters, and one with anything in it but the visible characters of ASCII is not taken. And the ID is no secret and proves nothing.
- **From anywhere**, with a function, for what is in no header. What it returns is taken as it is:

  ```ts
  // On AWS Lambda
  requestId({
    from: (ctx) => {
      const adapter = ctx.request.adapter;
      return adapter.name === "aws-lambda"
        ? adapter.context.awsRequestId
        : undefined;
    },
  });
  ```

- **The response says it only when asked**: `header: true` for `x-request-id`, or the name of another header. Then every response of the routes after it has it, a 500 too; what no route takes has it only with `onNoRoute`, as with every hook.
- **Put it first**, before [a timeout](a-timeout.md) and [the log](a-log.md), so that what they answer and write has the ID.
