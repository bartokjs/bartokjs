import { defineConfig } from "oxlint";
import config from "@cyco130/oxlint-config/react";
import ssr from "@cyco130/oxlint-config/ssr";

export default defineConfig({
	extends: [config, ssr],
	rules: {
		// Preact takes `class` and the other names of HTML.
		"react/no-unknown-property": "off",
	},
});
