// What `cf init` wrote, with the worker of
// `packages/bartok/docs/cloudflare-workers.md` in the place of its own: the
// entry, the flag for a request's signal, the bindings of the page's app,
// and the class of the Durable Object.
import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "bartok-as-written-cf",
		compatibilityDate: "2026-12-16",
		compatibilityFlags: ["enable_request_signal"],
		entrypoint,
		observability: { enabled: true },
		env: {
			// Without an ID each: `cf deploy` makes the namespaces.
			SESSIONS: bindings.kv(),
			CACHE: bindings.kv(),
			NOTES: bindings.kv(),
			// A secret in a real worker (`bindings.secret()`). A variable
			// here, so that there is one step less: the code reads both the
			// same way.
			SESSION_SECRET: bindings.text("not a secret: this worker is a test"),
		},
		exports: {
			Room: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
