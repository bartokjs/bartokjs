/** @type {import('@fastly/compute-js-static-publish').PublishContentConfig} */
const config = {
	// The client build's files, with the prerendered pages.
	rootDir: "./dist/client",

	server: {
		// A prerendered page is served without `.html` in its path.
		autoExt: [".html"],
		autoIndex: ["index.html"],
		// Vite's files have a hash of their content in their names.
		staticItems: ["/_app/assets/"],
		allowedEncodings: ["br", "gzip"],
	},
};

export default config;
