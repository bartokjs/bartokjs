# One file of an app

Some platforms take one module and nothing beside it: a worker, a service of Fastly Compute, a function that is uploaded as an archive. A bundler makes that module of the entry and everything it imports. Any bundler does; this is [Rolldown](https://rolldown.rs), which is what the tests of this repository deploy with.

**Tested:** the three kinds of bundle below are made by the tests of the repository, which run each where its platform's runtime can be started locally.

```ts
// build.ts
import { rolldown } from "rolldown";

const build = await rolldown({
  input: "src/entry.ts",
  // See below.
  platform: "node",
});
await build.write({
  file: "dist/index.mjs",
  format: "esm",
  codeSplitting: false,
});
await build.close();
```

What changes with the platform is what the bundle may leave as an import:

| For                                                       | Options                                                                                                                |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A function on Node: AWS Lambda, Netlify Functions, Vercel | `platform: "node"`                                                                                                     |
| A worker of Cloudflare                                    | `platform: "neutral"`, `resolve: { mainFields: ["module", "main"], conditionNames: ["workerd"] }`                      |
| A service of Fastly Compute                               | `platform: "neutral"`, `resolve: { mainFields: ["module", "main"], conditionNames: ["fastly"] }`                       |
| Deno: Deno Deploy, Netlify Edge Functions                 | `platform: "neutral"`, `resolve: { mainFields: ["module", "main"], conditionNames: ["deno"] }`, `external: [/^node:/]` |

- **`platform: "node"`** leaves the modules of Node (`node:fs` and the others) as imports, which is right where Node runs the file.
- **`platform: "neutral"`** assumes nothing. A bundler then also stops reading the `module` and `main` fields of a `package.json`, by which older packages say where they start, so those are named again: without them an import of such a package is left in the file as it is, and fails where the file runs.
- **`external: [/^node:/]`** leaves the modules of Node as imports where the runtime has them under those names without being Node, as Deno does.
- **`conditionNames`** says which runtime the bundle is for, in the word that packages know it by. Bartok chooses by it where an entry has a part for one runtime, and asks nothing of the runtime when the program runs: `bartokjs/serve` (the server of Node, Bun or Deno), `bartokjs/proxy` (Node's and Bun's ways to ask another server), and `bartokjs/fetch` (a file as Bun and Deno send one, and which runtime a request says it is on, by which `@bartokjs/ws` knows how a WebSocket is made behind that handler on Deno and in workerd). Without the word a bundle has what every runtime can run: it works, without what the runtime has of its own. The adapters of one platform (`bartokjs/cloudflare`, `/deno`, `/bun`, `/fastly`) need no word.
- **Bartok needs nothing of Node** in a worker or a service: no compatibility flag, no polyfill. The entries that read a disk (`bartokjs/static`, `/disk-storage`, `/node`) are not for a platform without one, and nothing else imports them.
- **A bundler leaves out what an app does not use.** A handler with two routes is about 26 KB, minified, and 9 KB compressed.

Files that the app reads when it runs (a folder for `serveStatic()`, say) are not part of the bundle: copy them beside it, where the platform has a disk, or give them to the platform to serve, where it has none. Each page says which.
