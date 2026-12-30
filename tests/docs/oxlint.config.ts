import { defineConfig } from "oxlint";
import config from "@cyco130/oxlint-config/node";

export default defineConfig({
	extends: [config],
	// The files that the docs' examples import are examples too.
	ignorePatterns: ["support", ".snippets*"],
});
