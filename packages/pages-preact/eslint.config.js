import config from "@cyco130/eslint-config/react";

/** @type {typeof config} */
export default [
	...config,
	{
		ignores: ["dist/", "node_modules/"],
	},
	{
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
		settings: {
			// The React rules, for Preact: there is no React to detect the
			// version of.
			react: { version: "19.0" },
		},
		rules: {
			// Preact takes `class` and the other names of HTML.
			"react/no-unknown-property": "off",
			// eslint-plugin-css-modules 2.12.0 calls `context.getFilename`,
			// which ESLint 10 no longer has, and takes the whole run down
			// with it.
			"css-modules/no-unused-class": "off",
			"css-modules/no-undef-class": "off",
		},
	},
];
