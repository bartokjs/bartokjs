# Bundling an app into one file

Some platforms only accept a single module: a Cloudflare worker, a Fastly Compute service, or a function that's uploaded as an archive. A bundler creates that module from the entry file and everything that it imports. Any bundler works. The examples here use [Rolldown](https://rolldown.rs), which is what the repository's tests use.

**Tested:** The repository's tests build the three kinds of bundles below, and run each one where its platform's runtime can be started locally.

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

The options depend on the platform, which decides what the bundle can leave as an import:

| Target                                                   | Options                                                                                                                |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Functions on Node: AWS Lambda, Netlify Functions, Vercel | `platform: "node"`                                                                                                     |
| Cloudflare Workers                                       | `platform: "neutral"`, `resolve: { mainFields: ["module", "main"], conditionNames: ["workerd"] }`                      |
| Fastly Compute                                           | `platform: "neutral"`, `resolve: { mainFields: ["module", "main"], conditionNames: ["fastly"] }`                       |
| Deno: Deno Deploy, Netlify Edge Functions                | `platform: "neutral"`, `resolve: { mainFields: ["module", "main"], conditionNames: ["deno"] }`, `external: [/^node:/]` |

- **`platform: "node"`** keeps Node's built-in modules (`node:fs` and the others) as imports. That's correct when Node runs the file.
- **`platform: "neutral"`** assumes nothing about the runtime. With it, the bundler also stops reading the `module` and `main` fields of a `package.json`, which older packages use to name their entry point. That's why `mainFields` lists them again. Without them, an import of such a package stays in the bundle unresolved, and fails at run time.
- **`external: [/^node:/]`** keeps Node's built-in modules as imports. Use it when the runtime isn't Node but provides those modules under the same names, as Deno does.
- **`conditionNames`** tells the bundler which runtime the bundle is for, with the export condition that packages use for that runtime. Bartok never detects the runtime when the program runs. It relies on export conditions instead, in the three entries that have runtime-specific code:
  - `bartokjs/serve` has the server for Node, Bun, or Deno.
  - `bartokjs/proxy` has Node's and Bun's own ways of sending a request to another server.
  - `bartokjs/fetch` sends a file the way Bun and Deno do, and it tells `@bartokjs/ws` which runtime it's on, so that a WebSocket can be created behind that handler on Deno and in workerd.

  Without a condition, the bundle gets the code that runs on every runtime. It works, but it doesn't use the runtime's own features. The adapters for a single platform (`bartokjs/cloudflare`, `/deno`, `/bun`, `/fastly`) don't need a condition.

- **Bartok doesn't depend on Node** in a worker or in a Fastly service, so it needs no Node compatibility flag and no Node polyfill. The entries that read from a disk (`bartokjs/static`, `/disk-storage`, `/node`) can't be used on a platform without one, and no other entry imports them.
- **The bundler removes the code that the app doesn't use.** A handler with two routes is about 26 KB minified, and 9 KB compressed.

Files that the app reads at run time, like a folder for `serveStatic()`, aren't part of the bundle. On a platform with a disk, copy them next to the bundle. On a platform without one, let the platform serve them. Each platform's page says which one applies.
