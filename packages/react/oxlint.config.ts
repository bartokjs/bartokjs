import { defineConfig } from "oxlint";
import config from "@cyco130/oxlint-config/react";
import ssr from "@cyco130/oxlint-config/ssr";

export default defineConfig({
	extends: [config, ssr],
});
