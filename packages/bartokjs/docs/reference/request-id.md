# Request ID

`requestId()` gives every request an ID, as `ctx.requestId`. The ID is either the one that the request arrived with, from a proxy or a platform, or a generated one. Use it to tell the log lines of one request apart, and to pass it on to the services that the request calls.

```ts
import { bartok, text } from "bartokjs";
import { requestId } from "bartokjs/request-id";

const app = bartok()
  .use(requestId({ from: "cf-ray" }))
  .get("/", (ctx) => text(ctx.requestId));
```

- **Generated**, by default: `crypto.randomUUID()`, or the return value of `generate`, which is given the context.
- **Reused**, with `from`: the name of a header (`cf-ray` behind Cloudflare, `x-request-id` behind many proxies), or a list of names, where the first header that the request has is used. A request that has none of them gets a generated ID.
- **A header's value is written by the client**, unless every request comes through a proxy that sets the header. So the value is cut at 128 characters, and a value that has anything but visible ASCII characters in it is ignored. And the ID isn't a secret, and it proves nothing.
- **From anywhere**, with a function, for an ID that isn't in a header. The function's return value is used as it is:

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

- **The response only has the ID when you ask for it**: `header: true` sends it as `x-request-id`, and a string names another header. Every response of the routes after `requestId()` then has the header, including a 500. A request that no route matches only gets it with `onNoRoute`, as with every hook.
- **Put it first**, before [a timeout](timeout.md) and [the log](request-log.md), so that their responses and their log lines have the ID.
