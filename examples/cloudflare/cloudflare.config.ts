import { defineConfig } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "bartok-example",
		compatibilityDate: "2026-12-01",
		entrypoint,
	},
});
