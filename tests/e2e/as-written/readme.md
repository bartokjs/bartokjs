# The deployment pages, as they are written

A project for each platform's page of the docs (`packages/bartokjs/docs/<platform>.md`), made of what the page shows and nothing else: its entry file, its configuration, its commands. The testbed beside this folder is built by a script of its own and asks what a platform does to a request. These ask whether somebody who follows a page gets an app that runs: the platform's own tool installs, bundles and deploys.

They are no members of the workspace. Each installs by itself, as a project outside this repository does, and has the packages as files while nothing is on npm:

```sh
pnpm build
node tests/e2e/as-written/pack.ts
```

That writes `vendor/bartokjs.tgz` and `vendor/bartokjs-ws.tgz` into every project and takes away what the project had installed of them, with its lockfile. Run it again when the packages have changed.

`check.ts` asks a project, where it runs, for what its page says, with `fetch` and a `WebSocket` alone:

```sh
node tests/e2e/as-written/check.ts <platform> <address>
```

Nothing here deploys by itself, and what a deployment costs is its owner's to know. Every project can be taken down with one command, which is under it.

## Cloudflare Workers, with Wrangler

`cloudflare-workers.md`, as its "With Wrangler" has it: the worker that Wrangler bundles, the app of "Plugins on Workers" as it is there (`src/plugins.ts`), a binding, a cookie store with a secret from `cloudflare:workers`, static assets, a WebSocket, and a hub in a Durable Object that is a binding. The three KV namespaces have no ID: Wrangler makes them when it deploys.

```sh
cd tests/e2e/as-written/cloudflare
npm install
npx wrangler types
npx wrangler dev       # node ../check.ts cloudflare http://127.0.0.1:8787
npx wrangler deploy    # node ../check.ts cloudflare https://<the address>
npx wrangler delete    # and the three namespaces: npx wrangler kv namespace list
```

The first deploy writes the IDs of the namespaces that it made into `wrangler.jsonc`. That is not to be committed: `git checkout wrangler.jsonc` after the worker is deleted.

## Cloudflare Workers, with `cf`

Cloudflare's `cf` is the CLI that Wrangler recommends since its 4.176, and it does not read `wrangler.jsonc`. It is what the page shows first. `cloudflare-cf` is what `cf init` writes (`cf` 1.2, for npm: Vite with Cloudflare's plugin, TypeScript 7), without its test, and with the worker of the project above in the place of its own. What differs from that project: the configuration is `cloudflare.config.ts`, the files of `public` are Vite's, and the room is a class of Cloudflare's `DurableObject` that the worker reaches through `ctx.exports`, with no binding, as the readme of `@bartokjs/ws` has it.

```sh
cd tests/e2e/as-written/cloudflare-cf
npm install
npx cf workers types
npx cf dev       # node ../check.ts cloudflare http://localhost:5173
npx cf deploy    # node ../check.ts cloudflare https://<the address>
npx cf workers delete bartok-as-written-cf    # and the three namespaces
```

## Vercel

`vercel.md`: `api/index.ts` as it is there, which Vercel builds, with `vercel.json`, a file in `public`, and the option that the page names for `tsconfig.json`, without which the built function does not find what it imports. `.vercelignore` is there for the packed packages alone: without it the CLI goes by `.gitignore`, which has them.

```sh
cd tests/e2e/as-written/vercel
npx vercel deploy --prod    # node ../check.ts vercel https://<the address>
npx vercel remove <the project's name>
```

## Netlify

`netlify.md`: the function and the edge function, each as it is there and bundled by Netlify, in one site: the edge function has an app of its own (`/edge`) and hands everything else on to the site, which is the function. The function is given `scheme: "https"`, as "What Netlify does" says.

```sh
cd tests/e2e/as-written/netlify
npm install
npm install --save-dev netlify-cli
npx netlify deploy --prod    # node ../check.ts netlify https://<the address>
npx netlify sites:delete <the site's ID>
```

## AWS Lambda

`aws-lambda.md`: the two entry files, bundled by the script of `bundling.md`, and the page's template with an HTTP API for the first function and the second as the page says to make it (`RESPONSE_STREAM`). The first serves a folder that is copied beside it, as "Files" says. A Web Function is not here.

```sh
cd tests/e2e/as-written/aws
npm install
npm run build
sam deploy --stack-name bartok-as-written --resolve-s3 --capabilities CAPABILITY_IAM
# node ../check.ts aws <Url>
# node ../check.ts aws-http-api <HttpApi>
# node ../check.ts aws-streaming <StreamingUrl>
sam delete --stack-name bartok-as-written
```

## Fastly Compute

`fastly-compute.md`: the entry file, `fastly.toml` and the two steps of the build as they are there, with the polyfill that the page names for an `AbortController` and a session in a signed cookie. `tsconfig.json` has the types of `@fastly/js-compute` and `src/polyfill.d.ts` declares the polyfill, as the page says.

```sh
cd tests/e2e/as-written/fastly
npm install
fastly compute serve      # node ../check.ts fastly http://127.0.0.1:7676
fastly compute publish    # node ../check.ts fastly https://<the address>
fastly service delete --force
```

The first `publish` writes the service's ID into `fastly.toml`. That is not to be committed: `git checkout fastly.toml` after the service is deleted.

## Google Cloud Run

`google-cloud-run.md`, its function: the entry file and the `package.json` as they are there, with the folder that "Files" serves. A service is not here. `.gcloudignore` is there so that `node_modules` is not uploaded.

```sh
cd tests/e2e/as-written/google-cloud-run
npm install
npx functions-framework --target=app    # node ../check.ts google-cloud-run http://localhost:8080
gcloud run deploy bartok-as-written --source . --function app \
  --base-image nodejs24 --region europe-west1 --allow-unauthenticated
# node ../check.ts google-cloud-run https://<the address>
gcloud run services delete bartok-as-written --region europe-west1
```

## Azure Functions

`azure-functions.md`: the entry file, `host.json`, `package.json` and `local.settings.json` as they are there, with the folder that "Files" serves and routes for what the page says of cookies and of bodies. Two of its checks have one answer on this machine and another on Azure, whose front end the Core Tools do not have: an encoded slash in a path, and a CORS preflight. `.funcignore` is there so that what a function app does not need is not published.

```sh
cd tests/e2e/as-written/azure-functions
npm install
func start                              # node ../check.ts azure-functions http://127.0.0.1:7071
func azure functionapp publish <the function app>
# node ../check.ts azure-functions https://<the function app>.azurewebsites.net
az functionapp delete --name <the function app> --resource-group <its group>
```

The function app is its owner's to make first, with Node as its runtime, and `func` is the Azure Functions Core Tools.

## What was run

On 2026-12-21, on a machine and not on a platform, each installed by itself (with pnpm, outside the workspace) and type-checked:

- **Cloudflare**: `wrangler types`, and `wrangler dev` (Wrangler 4.176, in workerd): the eleven checks pass.
- **Cloudflare with `cf`** (1.2): `cf workers types`, a type check with TypeScript 7.1, `cf dev` (the eleven checks pass) and `cf build`. Before that, `cf migrate` on a copy of the project above: it wrote `cloudflare.config.ts` and a `wrangler.config.ts` for the folder of the assets, kept Wrangler as the bundler, and the eleven checks passed in `cf dev` with the worker as it was.
- **Fastly**: the build of `fastly.toml` (with the compiler of this package, 4.4.2), and the service in Viceroy: the three checks pass.
- **AWS**: `node build.ts`, and both functions behind the stand-in for a function URL of the core's tests: the checks of `aws` and `aws-streaming` pass.
- **Vercel, Netlify**: the three entry files were imported by Node and called with a request. Neither platform's tool was run.

On its platform:

- **Cloudflare**, on 2026-12-21, on a `workers.dev` address: `wrangler deploy` made the three namespaces, and the eleven checks pass.

- **Vercel**, on the same day: a 500 for every request until `tsconfig.json` had `rewriteRelativeImportExtensions`, which the page did not say. With it the four checks pass.

- **Netlify**, on the same day: Netlify bundled both functions from their source, and the seven checks pass.

npm asked for its word before it ran the install scripts of a few packages of the tools (Wrangler's, the Netlify CLI's): `npm install-scripts approve`. It writes what was allowed into `package.json` (`allowScripts`), which is not to be committed either.

- **AWS**, on the same day: `npm run build` and `sam deploy`, and the checks pass at the three addresses.

- **Fastly**, on the same day: the build stopped at `js-compute-runtime: command not found` until the script named it with `npx`, which the page did not. With it the three checks pass.

- **Cloudflare with `cf`**, on the same day: `cf deploy` built the worker with Vite and made the three namespaces, without writing anything into `cloudflare.config.ts`, and the eleven checks pass.

All six have run on their platforms.

- **Google Cloud Run**, on 2026-12-25, on a machine alone: installed by npm, type-checked, and the function in Google's Functions Framework (5.0.5), started with the page's command, on Node 22, 24 and 26: the seven checks pass. Deployed the same day with the page's command (gcloud 596, `europe-west1`, the base image `nodejs24`): Google's build took the TypeScript file as `main`, with no `build` script and no lockfile, and the seven checks pass at the `run.app` address.

- **Azure Functions**, on the same day: installed by npm, type-checked, and the function in the Azure Functions host (Core Tools 4.17.0), started with the page's command, on Node 22, 24 and 26, with the TypeScript file as `main`: the checks pass. After the testbed had run on Azure the page was corrected (`proxy: 1` in the entry, its "CORS", what Azure's front end does to a path) and the project with it: the fifteen checks pass on this machine, and on Azure, where it was published with the page's command (`func azure functionapp publish`, the Flex Consumption plan, Node 24, `swedencentral`): Azure took the TypeScript file as `main` and `"type": "module"`, with `node_modules` as npm had installed it here.

After that the page was written for `cf`, and both Cloudflare projects were given what it has now: a compatibility date after 2026-11-17 and no flag `enable_request_signal`, which workerd says is the default from that date. Both were deployed with the flag. As they are now they ran on a machine alone (`cf dev`, `wrangler dev`: the eleven checks pass in each). The page's two options for the assets, `assets.runWorkerFirst` and a binding of them, were tried in this project on a machine too, in `cf dev` and in what `cf build` wrote, and are not in it.
