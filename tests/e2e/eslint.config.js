import config from "@cyco130/eslint-config/node";

/** @type {typeof config} */
export default [
	...config,
	{
		ignores: [
			"**/dist/",
			"deploy/vercel/api/",
			"deploy/fastly/bin/",
			"as-written/",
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
	},
];
