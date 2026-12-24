import config from "@cyco130/eslint-config/react";

/** @type {typeof config} */
export default [
	...config,
	{
		ignores: [
			"dist/",
			"spa/dist/",
			"localized/dist/",
			".cloudflare/",
			"node_modules/",
		],
	},
	{
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
		settings: {
			react: { version: "19.0" },
		},
		rules: {
			// eslint-plugin-css-modules 2.12.0 calls `context.getFilename`,
			// which ESLint 10 no longer has, and takes the whole run down
			// with it.
			"css-modules/no-unused-class": "off",
			"css-modules/no-undef-class": "off",
		},
	},
];
