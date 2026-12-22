import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// `cf` builds the worker with Vite, and Cloudflare's plugin runs it in
// workerd in development.
export default defineConfig({
	plugins: [cloudflare()],
});
