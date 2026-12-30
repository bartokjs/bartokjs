# The docs' snippets

Type-checks the `ts` and `tsx` snippets of the documentation in `packages/bartokjs/docs` against the packages' source, so a change to an API fails here when a page still shows the old one. It needs no build.

```sh
pnpm --filter @bartokjs/tests-docs run test:snippets

# One page, or a folder of pages
node src/check.ts ../../packages/bartokjs/docs/guide/routes.md
```

An error is reported with the page's path and the line of the page.

## How a snippet is checked

`src/snippets.ts` writes every snippet as a module of its own, into `.snippets/` here, with a `tsconfig.json` that resolves `bartokjs`, `@bartokjs/ws`, and `@bartokjs/openapi` to their source. `src/check.ts` runs `tsc` on that project.

- **A snippet that starts with an import is a whole module.** It's checked as it is.
- **Any other snippet is a fragment.** It gets the page's prelude before it: the imports and declarations that the page's snippets assume. The prelude is in a comment at the end of the page, which the website doesn't show:

  ```md
  <!-- snippets
  import { bartok, json } from "bartokjs";
  declare const db: Db;
  -->
  ```

- **A snippet imports its page's example files from `support/`.** The files that the guide's examples import, such as `./users.ts` and `./links.ts`, are in `support/guide/`. `support/recipes/`, `support/extending/`, and `support/reference/` have the files for those folders, and `support/` itself has the files for the pages beside the folders. They're copied next to the snippets' modules.
- **A snippet that can't be checked** has `<!-- snippet: skip -->` on the line before it.
- **The libraries that the examples use**, such as Zod, pino, and Express, are development dependencies of this package.

Three files of `support/extending/` (`messages.ts`, `message-request.ts`, `message-adapter.ts`) are the blocks of `extending/writing-an-adapter.md`, and say so at the top. Write them again when the page changes. `support/recipes/matcher.gen.ts` is what the script of `recipes/a-faster-route-matcher.md` wrote for `support/recipes/app.ts`. It has to be written again when Bartok's matcher changes, and the check fails with a message that says so.

## Which pages are checked

`CHECKED` in `src/snippets.ts` lists them: the guide, the recipes, the pages of "Extending Bartok", the FAQ, the terms page, the tour, `server.md`, `aws-lambda.md`, and two pages of the reference (`compress.md`, `localized-routes.md`).

Not checked yet:

- **The other pages of the reference.** Their snippets are fragments, and the pages have no prelude. To add a page, give it a prelude, and add it to `CHECKED`.
- **The other platforms' pages, `bundling.md`, and `behind-a-proxy.md`.** The platforms' snippets need the platforms' types.
- **The documentation of Bartok Pages** (`packages/pages/docs`).

## The website's type hovers

The website shows the type of a name in a snippet when the pointer is on it. It asks TypeScript for those types, of the same modules: `website/src/type-hovers.ts` imports `writeSnippets()` from `src/snippets.ts`, and writes into a folder of its own here (`.snippets-site/`). It writes every page of the documentation and the repository's readme, and a snippet has hovers when it type-checks. So a page that gets a prelude gets hovers too, whether it's in `CHECKED` or not.
