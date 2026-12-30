# Bartok on AWS Lambda

A small API that runs as a Lambda function behind a function URL: a link shortener that only reads its links, so there's nothing to set up. [SAM](https://docs.aws.amazon.com/serverless-application-model/) deploys it.

```sh
pnpm install
pnpm dev
```

`pnpm dev` runs the app in a server on Node, and restarts it when a file changes. Lambda only invokes the function on AWS, so the app has a second entry file for development. It listens on port 3000, or on the `PORT` of the environment:

```sh
curl localhost:3000/
curl localhost:3000/links
curl -i localhost:3000/docs
```

`pnpm build` bundles the function into `dist/index.mjs`, with Rolldown.

| Route         | What it does                                                       |
| ------------- | ------------------------------------------------------------------ |
| `GET /`       | Returns a line of text with the name of the adapter.               |
| `GET /links`  | Lists the links as JSON.                                           |
| `GET /{slug}` | Redirects to the link's URL, or returns a 404 for an unknown slug. |

- `src/app.ts` is the app, and `src/links.ts` has its links.
- `src/lambda.ts` is the function. `createLambdaHandler()` makes its handler from the app.
- `src/dev.ts` starts the same app with `serve()`, for development. The function's bundle doesn't include it.
- `build.ts` bundles the function into one file.
- `template.yaml` is the SAM template: one function for Node.js 24, with a public function URL.

## Deploy

```sh
pnpm build
sam deploy --stack-name bartok-example --resolve-s3 --capabilities CAPABILITY_IAM
```

`sam deploy` prints the function's URL as the output `Url`. The function is public: `AuthType: NONE` lets anyone who has the URL call it.

```sh
curl https://<id>.lambda-url.<region>.on.aws/
curl https://<id>.lambda-url.<region>.on.aws/links
curl -i https://<id>.lambda-url.<region>.on.aws/docs
```

```sh
sam delete --stack-name bartok-example
```

`sam delete` removes the function again.

[AWS Lambda](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/aws-lambda.md) explains HTTP APIs, a function that streams, files, uploads, and what AWS does to requests and responses.

`pnpm test` type-checks the app.
