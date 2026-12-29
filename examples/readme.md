# Examples

Each folder is a small app that depends on the published packages, so you can copy one out of the repository and start from it:

```sh
npx giget@latest gh:bartokjs/bartokjs/examples/notes#latest my-app
cd my-app
pnpm install
pnpm start
```

`#latest` is the branch of the last release, where every example works with the packages that are on npm. On `main`, an example can use something that isn't published yet.

Each example's readme lists its commands and what to try. Each example also has an `AGENTS.md`, which points a coding agent at the docs in `node_modules`. To have a coding agent copy one and make it your project, see [Starting a project with a coding agent](../packages/bartokjs/docs/starting-with-a-coding-agent.md).

To run an example inside this repository, run `pnpm install` and `pnpm build` at the root first. pnpm links the packages from the workspace, and the examples import what was built.

## APIs

- [`starter`](starter) is the smallest API to start a project from: two routes, a test, and a script that restarts the server when a file changes. The same entry file runs on Node, Bun, and Deno.
- [`notes`](notes) is an API for notes with users, validation, and error responses. The same entry file runs on Node, Bun, and Deno.
- [`graphql`](graphql) is GraphQL Yoga mounted in a Bartok app.
- [`uwebsockets`](uwebsockets) is a link shortener's API on uWebSockets.js.

## One API on each platform

These five are the same link shortener API, each with its platform's entry file, configuration, and commands. See [Deploying](../packages/bartokjs/docs/deploying.md) for each platform's page in the docs, which the example follows.

- [`cloudflare`](cloudflare) runs on Cloudflare Workers.
- [`vercel`](vercel) runs on Vercel.
- [`netlify`](netlify) runs on Netlify.
- [`aws-lambda`](aws-lambda) runs on AWS Lambda, and SAM deploys it.
- [`fastly`](fastly) runs on Fastly Compute. It needs the Fastly CLI.

## Apps with pages

These four are one app, built with [Bartok Pages](../packages/pages) and React, in four setups:

- [`pages-node`](pages-node) runs on Node. In development, the app runs inside Vite's development server.
- [`pages-custom-server`](pages-custom-server) runs on Bun, and starts its own server in development too. Use this setup for Bun's or Deno's server, or for uWebSockets.js.
- [`pages-cloudflare`](pages-cloudflare) runs as a Cloudflare Worker. Cloudflare's Vite plugin builds it and runs it in development.
- [`pages-fastly`](pages-fastly) runs as a Fastly Compute service, with vite-plugin-fastly. It needs the Fastly CLI.

[`pages-spa`](pages-spa) is the same app as a single-page app, with no server: The browser renders every page and loads its data, and the build is a folder of files for a static file host.

`_template` is the scaffold that a new example starts from.
