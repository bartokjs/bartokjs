# AWS Lambda

**Tested:** The repository's tests run the two handlers below in Lambda's own Node.js runtime (the container image that AWS publishes), behind a stand-in for a function URL that was written from AWS's documentation. The repository's test app was also deployed to AWS on 2026-12-21 with a template like the one below, and its tests ran against a function URL for each handler and against an HTTP API: requests and responses, streamed bodies, files, request bodies, cookies and sessions, server-sent events, the cache, CORS, and `waitUntil()`. [On a deployment](#on-a-deployment) lists what AWS does differently from a server. The server for a Web Function was started locally, with the environment variable set by hand. **Not yet tested on AWS:** a Web Function, `s3Storage()` with a role's credentials, and CloudFront in front of a function.

There are three ways to run an app on Lambda:

|                                             | The entry file uses            | Use it for                                                                                                                               |
| ------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A function that returns a complete response | `createLambdaHandler`          | A function URL, or an HTTP API of API Gateway. It costs nothing while there's no traffic.                                                |
| A function that streams its response        | `createStreamingLambdaHandler` | A function URL with the invoke mode `RESPONSE_STREAM`: bodies over 6 MB, server-sent events, and work that continues after the response. |
| A server (a Web Function)                   | `serve()`                      | Steady traffic. One execution environment handles many requests at the same time.                                                        |

## A function

```ts
// src/lambda.ts
import { createLambdaHandler } from "bartokjs/aws-lambda";
import { app } from "./app.ts";

export const handler = createLambdaHandler(app.createHandler());
```

Lambda deploys an archive of a folder. Bundle the entry file into that folder as `index.mjs`, with `platform: "node"` ([Bundling](bundling.md)). Then deploy it, for example with [SAM](https://docs.aws.amazon.com/serverless-application-model/):

```yaml
# template.yaml
AWSTemplateFormatVersion: "2010-09-09"
Transform: AWS::Serverless-2016-10-31

Resources:
  App:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: dist/
      Handler: index.handler
      Runtime: nodejs24.x
      MemorySize: 512
      Timeout: 30
      FunctionUrlConfig:
        AuthType: NONE
        InvokeMode: BUFFERED

Outputs:
  Url:
    Value: !GetAtt AppUrl.FunctionUrl
```

```sh
sam deploy --stack-name my-app --resolve-s3 --capabilities CAPABILITY_IAM
```

- **`AuthType: NONE` makes the function public.** Anyone who has its URL can call it. That's what a public site needs, and it's wrong for anything else.
- **To use an HTTP API** instead of the function URL, or in addition to it, give the function an event: `Events: { Api: { Type: HttpApi } }`. The handler stays the same. It only accepts payload format 2.0, which HTTP APIs and function URLs send. REST APIs and load balancers don't.
- **A named stage** (`/prod`) is part of the path that the app receives. Mount the app under it with `bartok().use("/prod", app)`, or use the `$default` stage.
- **`request.waitUntil()` delays the response here.** Lambda suspends a function when it returns, so the handler doesn't return until that work is done.
- **A response can't be larger than 6 MB**, and a streamed body is buffered to its end before anything is sent.

## A function that streams

```ts
// src/lambda.ts
import { createStreamingLambdaHandler } from "bartokjs/aws-lambda";
import { app } from "./app.ts";

export const handler = createStreamingLambdaHandler(app.createHandler());
```

Use the same template, with `InvokeMode: RESPONSE_STREAM`. The body is sent as it's produced, and `request.waitUntil()` no longer delays the response: The response ends first, and the function waits for the work afterwards. This handler only works with a function URL. An HTTP API can't stream, and a streaming handler doesn't return a usable response to an invocation that isn't a streaming one.

## A server

Lambda can also run a function that's a plain HTTP server, which AWS calls a [Web Function](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-nodejs.html). It needs no adapter. The server has to listen on the address in the `AWS_LAMBDA_HTTP_ENDPOINT` environment variable, which has the form `host:port`. `serve()` doesn't read that variable, so the entry file parses it:

```ts
// src/server.ts
import { serve } from "bartokjs/node";
import { app } from "./app.ts";

const endpoint = process.env.AWS_LAMBDA_HTTP_ENDPOINT!;
const colon = endpoint.lastIndexOf(":");

serve(app, {
  hostname: endpoint.slice(0, colon),
  port: Number(endpoint.slice(colon + 1)),
});
```

AWS bills the two kinds differently. A function is billed for the duration of each request. A Web Function is billed for the CPU time that it uses, and for the memory of each execution environment for as long as the environment exists. So a function is cheaper for low traffic and for traffic in bursts, and a server is cheaper for steady traffic. AWS's page explains how to configure a function as a Web Function.

## Files

A function's file system has the files that were deployed with it. Copy the folder next to `index.mjs` and serve it from there:

```ts
import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";

const appWithFiles = bartok()
  .use(app)
  .use(serveStatic(new URL("./public", import.meta.url)));
```

In a bundle, `import.meta.url` is the URL of the bundle file, so `public` has to be next to `index.mjs`.

**For most sites, this isn't what you want.** Every request for a file invokes the function: You pay for each one, a visitor may wait for a function that has to start first, a file over 6 MB needs the function that streams, and nothing caches the files unless you put a CDN in front. The usual setup on AWS is to put the files in an S3 bucket, with CloudFront in front of both: The bucket is the origin for the paths of the files, and the function URL is the origin for everything else. With CloudFront in front, the handler needs `origin` or `proxy`, as [Scheme, host, and client address](#scheme-host-and-client-address) below explains. Serving files from the function is fine for a few small ones, like a `favicon.ico` and a `robots.txt`, and for a site with little traffic.

## Uploads

**Store uploaded files in S3, not on the function's disk.** A function can only write to `/tmp`, and `/tmp` belongs to one execution environment: It has 512 MB unless the function is configured for more, the other environments that Lambda runs beside it don't see it, and it's gone when Lambda retires the environment. `diskStorage()` there keeps a file for as long as one request needs it, at best. [`s3Storage()`](reference/forms.md#storing-uploaded-files) needs no SDK, and it can sign with the credentials of the function's role, which Lambda puts into the environment:

```ts
import { s3Storage } from "bartokjs/s3-storage";

const uploads = s3Storage({
  bucket: "my-app-uploads",
  region: process.env.AWS_REGION!,
  credentials: () => ({
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    sessionToken: process.env.AWS_SESSION_TOKEN,
  }),
});
```

The role needs permission to read, write, and delete the bucket's objects, and to list them for `sweep()`.

**A request to a function can't be larger than 6 MB**, according to [AWS's quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html), and a file takes up a third more than its size there, because the event carries it in Base64. A larger upload never reaches the function: AWS responds with a 413. For those, the browser has to send the file to S3 itself, with a presigned URL that a route of the app creates. [Uploads that go straight to the bucket](recipes/uploads-straight-to-the-bucket.md) shows how, with a small library for the signature.

## Scheme, host, and client address

The client's address comes from the event, the scheme is `https`, and the host is the `Host` header. There's nothing to configure.

If something else is in front of the function, like CloudFront in front of a function URL, `createLambdaHandler` and `createStreamingLambdaHandler` accept `origin` and `proxy`, as a server does. [Behind a proxy](behind-a-proxy.md) explains both options.

## What's different

[AWS Lambda](reference/adapters.md#aws-lambda) in the reference has the full list. In short:

- A request has no `abortSignal`, because Lambda doesn't notify a function when a client disconnects.
- There's no `closingSignal`.
- A function URL passes the path on as the client sent it. An HTTP API decodes it first, so a `%2F` is already a slash when the request reaches the function.
- A response has none of the headers of a connection, like `Connection` and `Upgrade`. The adapter leaves them out.

## On a deployment

This is what the deployed test app showed. AWS does all of it, before a function is invoked or after it has responded.

A function URL and an HTTP API:

- **The function receives the public URL and the public `Host` header**, and the client's real address. A client's `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-For` change nothing.
- **An instance handles one request at a time.** A request that arrived while another was still being answered went to a second instance, which has its own memory.
- **The account limits how many instances run at once.** Of 20 requests that were sent together, some were refused: with a 429 from a function URL (`ConcurrentInvocationLimitExceeded`), and with a 503 from an HTTP API. A new account has a low limit.
- **The response to a `HEAD` says `Content-Length: 0`**, and not the length that the `GET` has.
- **A request body over the limit gets a 413 from AWS.** The limit is 6,291,456 bytes for the event, and a binary body is in Base64 there: A body of 4.4 MB arrived, and one of 5.9 MB didn't.
- **`request.waitUntil()` delays the response of `createLambdaHandler`, and not that of `createStreamingLambdaHandler`.** With 100 ms of work, the first responded 100 ms later.
- **WebSockets don't work.** A function has no connection to upgrade.

A function URL:

- **The path arrives as the client sent it**, with its `//` and its `%2F`.
- **AWS refuses a `%` that doesn't start an escape**, in the path or in the query string (`?y=%zz`), with a 400. The function isn't invoked.
- **A response without a `Content-Type` gets `application/json`**, even when it has no body.
- **A streamed response arrives while it's produced**, in chunks and without a `Content-Length`, even when the response has one.
- **A streamed response whose body fails halfway looks complete to the client.** The function fails, but the client gets the part that was sent, and a normal end.
- **The function isn't notified when a client disconnects.** A streamed body was produced to its end after the client was gone.

An HTTP API:

- **The path is decoded twice before the function receives it.** `%2F` and `%252F` both arrive as a slash, `%2541` arrives as `A`, and `//` arrives as `/`. A `%3F` starts the query string, so `/a%3Fb` arrives as the path `/a`. A `%25` that isn't followed by two hex digits gets a 400 from API Gateway. So a path parameter can't carry a slash, a question mark, or a percent sign there. Put such a value in the query string.
- **The query string arrives as it was sent**, even with a `%` that doesn't start an escape.
- **A response without a `Content-Type` gets `text/plain; charset=utf-8`.**
- **A function with `createStreamingLambdaHandler` behind it gets a 500 from API Gateway**, as [A function that streams](#a-function-that-streams) says.

## Not verified on a deployment yet

- `s3Storage()` with the credentials of a function's role.
- A Web Function as a whole: whether `serve()` starts listening in time, what the client's address and the scheme of a request are there, and what the execution environment does on SIGTERM.
- CloudFront in front of a function URL, with `origin` or `proxy`, and an HTTP API with a named stage.
