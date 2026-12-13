# AWS Lambda

**Tested:** the two handlers below, in Lambda's own runtime for Node.js (the container image that AWS publishes), behind a stand-in for a function URL that was written after AWS's documentation, by the tests of the repository. The server for a Web Function was started on a machine with the variable set by hand. **Not yet:** AWS itself. The template was not deployed, and what an HTTP API, a function URL and a Web Function do there is from AWS's documentation.

There are three ways to run an app on Lambda.

|                                               | The entry                      | For                                                                                                       |
| --------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| A function that answers with a whole response | `createLambdaHandler`          | A function URL, or an HTTP API of API Gateway. Costs nothing while nobody comes.                          |
| A function that streams its response          | `createStreamingLambdaHandler` | A function URL with the invoke mode `RESPONSE_STREAM`: bodies over 6 MB, events, work after the response. |
| A server (a Web Function)                     | `serve()`                      | Steady traffic. One environment answers many requests at a time.                                          |

## A function

```ts
// src/lambda.ts
import { createLambdaHandler } from "@bartokjs/bartok/aws-lambda";
import { app } from "./app.ts";

export const handler = createLambdaHandler(app.createHandler());
```

Lambda takes an archive of a folder. Make one file of the entry in it, as `index.mjs`, with `platform: "node"` ([bundling.md](bundling.md)). Then, with [SAM](https://docs.aws.amazon.com/serverless-application-model/):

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

- **`AuthType: NONE` opens the function to anyone** who has its address. That is what a public site wants, and nothing else does.
- **For an HTTP API** in place of the function URL, or beside it, the function gets an event: `Events: { Api: { Type: HttpApi } }`. The handler is the same. Only an HTTP API and a function URL send what it takes, which is payload format 2.0: a REST API and a load balancer do not.
- **A stage with a name** (`/prod`) is part of the path that the app is asked for. Put the app under it, `bartok().use("/prod", app)`, or use the stage `$default`.
- **`request.waitUntil()` holds the response back here**: a function is stopped when it returns, so it does not return before that work is done.
- **A response is 6 MB at most**, and a body that comes over time is read to its end before anything is sent.

## A function that streams

```ts
// src/lambda.ts
import { createStreamingLambdaHandler } from "@bartokjs/bartok/aws-lambda";
import { app } from "./app.ts";

export const handler = createStreamingLambdaHandler(app.createHandler());
```

The same template, with `InvokeMode: RESPONSE_STREAM`. A body is sent as it comes, and `request.waitUntil()` no longer holds the response back: the response is ended first, and the function waits then. An HTTP API cannot stream, and a function that was made for a stream answers nothing useful to an invocation that is not one, so this is for a function URL alone.

## A server

Lambda also runs a function that is a plain HTTP server, which AWS calls a [Web Function](https://docs.aws.amazon.com/lambda/latest/dg/web-functions-nodejs.html). No adapter is needed for one. It is to listen where the variable `AWS_LAMBDA_HTTP_ENDPOINT` says, as `host:port`, which `serve()` does not read by itself:

```ts
// src/server.ts
import { serve } from "@bartokjs/bartok/node";
import { app } from "./app.ts";

const endpoint = process.env.AWS_LAMBDA_HTTP_ENDPOINT!;
const colon = endpoint.lastIndexOf(":");

serve(app, {
  hostname: endpoint.slice(0, colon),
  port: Number(endpoint.slice(colon + 1)),
});
```

AWS bills the two kinds differently: a function for the time of each request, a Web Function for the CPU that it uses and for the memory of each environment for as long as that is there. So a function is the cheaper one for little traffic and for traffic in bursts, and a server for traffic that is steady. How a function is made a Web Function is on AWS's page.

## Files

A function has a disk, with what was deployed with it. Copy the folder beside `index.mjs` and serve it from there:

```ts
import { bartok } from "@bartokjs/bartok";
import { serveStatic } from "@bartokjs/bartok/static";
import { app } from "./app.ts";

const appWithFiles = bartok()
  .use(app)
  .use(serveStatic(new URL("./public", import.meta.url)));
```

In a bundle, `import.meta.url` is the address of the bundle, so `public` goes beside `index.mjs`.

## What a request says

The address of the client is the one that the event says, the scheme is `https`, and the host is the `Host` header: nothing is to be set. Behind something else that the public comes by, as CloudFront in front of a function URL, `createLambdaHandler` and `createStreamingLambdaHandler` take `origin` and `proxy` as a server does: see [behind-a-proxy.md](behind-a-proxy.md).

## What is different

The whole list is under [AWS Lambda](../readme.md#aws-lambda) in the readme. In short: a request has no `abortSignal`, since nothing tells a function of a client that goes away; there is no `closingSignal`; and a path comes as the client sent it from a function URL, and decoded from an HTTP API, where a `%2F` has become a slash before the function is asked.

## To be seen on a deployment

- What an HTTP API does to a path with encoded characters, against what the adapter assumes of it.
- Whether a function URL sends the length that a streamed response says, and what a client sees of a body that fails after its first piece.
- A Web Function as a whole: that `serve()` listens in time, what a request says there of the client's address and the scheme, and what the environment does on SIGTERM.
