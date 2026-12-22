// What Fastly's static publisher publishes, and how its server finds a
// file: the browser's files of the renderer that `RENDERER` names.
/** @type {import('@fastly/compute-js-static-publish').PublishContentConfig} */
const config = {
	rootDir: `./dist/${process.env.RENDERER ?? "react"}-fastly/client`,

	server: {
		// A page that the build wrote is asked for without `.html`.
		autoExt: [".html"],
		autoIndex: ["index.html"],
		staticItems: ["/_app/assets/"],
		allowedEncodings: ["br", "gzip"],
	},
};

export default config;
