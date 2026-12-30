# Starting a project with a coding agent

Bartok is newer than what a coding agent learned from, so an agent that's asked for a Bartok app writes what it knows from other frameworks. In a project that exists, the docs that are installed with the packages prevent that. A new project has nothing installed yet, so give your agent this page first:

```text
Start a new Bartok project in ./my-app.
Read https://bartokjs.dev/docs/starting-with-a-coding-agent.md first,
and follow it. It has you copy one of Bartok's examples with `npx giget`.
```

Add what you already know to the prompt: an API or an app with pages, where it runs, React or Preact. The agent asks about the rest. The prompt names `npx giget` because an agent may refuse to run a command that it only found on a web page, or stop to ask you about it.

The rest of this page is written for the agent.

## What you need to know first

Bartok was first released in December 2026. Don't write Bartok code from memory, and don't assume that it works like Express, Fastify, Hono, Next.js, or React Router. Two examples of what goes wrong: `/links/:id` is a route for the literal path `/links/:id`, because a parameter is written `/links/{id}`. And a handler that returns a plain object is a type error, because a handler returns a response like `json()`.

The packages are installed with their docs, which match the installed version. Step 4 tells you where they are.

## 1. Copy an example

A project starts as a copy of an example. Don't write the project's files yourself: An example has the entry files, the configuration, and versions of the dependencies that work together.

Ask the user about what their request doesn't decide: whether the project is an API or an app with pages, where it runs, and for an app with pages, whether it's rendered with React or Preact. Then choose the example:

| The user wants                                                            | Example               |
| ------------------------------------------------------------------------- | --------------------- |
| An API with a server on Node, Bun, or Deno                                | `starter`             |
| An API on Cloudflare Workers                                              | `cloudflare`          |
| An API on Vercel                                                          | `vercel`              |
| An API on Netlify                                                         | `netlify`             |
| An API on AWS Lambda                                                      | `aws-lambda`          |
| An API on Fastly Compute                                                  | `fastly`              |
| An API on uWebSockets.js                                                  | `uwebsockets`         |
| An app with pages, with a server on Node                                  | `pages-node`          |
| An app with pages, with a server on Bun, on Deno, or on uWebSockets.js    | `pages-custom-server` |
| An app with pages on Cloudflare Workers                                   | `pages-cloudflare`    |
| An app with pages on Fastly Compute                                       | `pages-fastly`        |
| A single-page app, with no server                                         | `pages-spa`           |
| A static site: an app with pages that are all prerendered, with no server | `pages-node`          |

```sh
npx giget@latest gh:bartokjs/bartokjs/examples/<example>#latest <folder>
```

Keep the `#latest`: It's the branch of the last release, where every example works with the packages that are on npm. Without it, the command copies from `main`, where an example can use something that isn't published yet.

Some of these need one more step:

- **Another platform for an API**, such as Google Cloud Run or Azure Functions: Copy `starter`, and follow the platform's page. See [Deploying](deploying.md) for the list of the platforms.
- **An API on two platforms**, such as a server on Node and a function on AWS Lambda: Copy the example of the one that the user develops on, which is `starter` for a server. Then add the other platform's entry file and configuration from its page. Both entry files import the same `src/app.ts`.
- **Deno or uWebSockets.js for an app with pages**: `pages-custom-server` runs on Bun. See [The runtime's own server in development](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/runtime-server-in-development.md) for the other two.
- **A static site**: Follow [Static sites](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/static-sites.md) after copying `pages-node`.
- **Preact**: The examples with pages are written for React. Step 2 has the changes.

## 2. Make it the user's project

- Change `name` in `package.json`. It's `@bartokjs/example-<example>` in the copy.
- Read the copy's `readme.md`. It lists the example's commands, and what each file does.
- Install the dependencies with the package manager that the user prefers. With pnpm 12, the examples for Cloudflare Workers and for Fastly Compute need a flag for their dependencies' install scripts, and the copy's `readme.md` has the command. pnpm 12 also holds back a package that's less than a day old, which Bartok's packages are on the first day after a release. In a fresh copy, pnpm writes its exceptions for them into a `pnpm-workspace.yaml`, as `minimumReleaseAgeExclude` entries, and the install succeeds. With a lockfile that already has such a version, such as one that an older pnpm wrote, the install fails with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, and the error lists the packages. Add Bartok's to `minimumReleaseAgeExclude` by their names, `bartokjs` and `"@bartokjs/*"`, which have no version and so apply to the next release too. If the list has another project's package, remove the lockfile and install again: pnpm then chooses a version of it that's old enough.

The examples other than `starter` are small apps: a link shortener, or an API for notes. Keep the example's routes and pages until the user's first one works, and then remove them.

To render an app with pages with Preact, make these changes before you install:

- In `package.json`, replace `@bartokjs/react` with `@bartokjs/preact`, which has the same version as `@bartokjs/pages`. Remove `react`, `react-dom`, `@vitejs/plugin-react`, `@types/react`, and `@types/react-dom`. Then add `preact` as a dependency and `@preact/preset-vite` as a development dependency with the package manager, which chooses their versions and installs everything: `pnpm add preact` and `pnpm add -D @preact/preset-vite`.
- In `vite.config.ts`, import `pages` from `@bartokjs/preact/vite`, and replace React's plugin with `preact()` from `@preact/preset-vite`.
- In `tsconfig.json`, add `"jsxImportSource": "preact"` next to `"jsx": "react-jsx"`.
- In `src`, import `Link` and the hooks for pages from `@bartokjs/preact`, `useState` and the other hooks from `preact/hooks`, and the type `ComponentChildren` from `preact` in place of `ReactNode`. A text field's `onChange` becomes `onInput`.
- In `AGENTS.md` and in `readme.md`, replace "React" with "Preact", and `@bartokjs/react` with `@bartokjs/preact`. The readme also describes React's plugin and React's production build, which the copy no longer has.

Don't edit `src/routes.gen.ts` and `src/routes.client.gen.ts`. Vite generates both again when it starts, with the new renderer.

## 3. Check that it runs

Start the project with the command that its `readme.md` gives for development, and request a route or a page. Some of the commands need a tool or an account: the Fastly CLI for `fastly` and `pages-fastly`, and a Vercel login for `vercel dev`. Without a Vercel login, run the `vercel` example with `pnpm dev:node`, which its `readme.md` describes. Without the Fastly CLI, ask the user to install it. Take the server's address from the command's output, and not from the readme: When the port is taken, Vite listens on the next one, and the request would go to whatever has the readme's port, such as another copy of the same example. Then run the `test` script, which type-checks the project. Fix what fails before you add anything.

## 4. Read the installed docs before you write code

The copy has an `AGENTS.md`. Read it now, and keep it in the project. It names the files to read before you write or change a route or a page:

- `node_modules/bartokjs/llms.txt` lists how Bartok differs from other frameworks, and every page of its docs. The pages are in `node_modules/bartokjs/docs`.
- `node_modules/@bartokjs/pages/llms.txt` does the same for Bartok Pages, in a project that has pages.

Read these files and not the pages on the website when both exist: The website describes the latest release, and the installed files describe the version that the project uses.

## Adding Bartok to a project that exists

Install the packages, and add a few lines to the project's `AGENTS.md`, or to the instructions file that the agent reads. See [Getting started](guide/getting-started.md#working-with-a-coding-agent) for the lines for an API, and [Setup](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/setup.md#working-with-a-coding-agent) for the lines for an app with pages.
