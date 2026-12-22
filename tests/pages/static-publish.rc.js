// For Fastly's static publisher, which puts the browser's files of what was
// built for Fastly Compute into a KV Store: the service has no disk. The
// tests publish to a store on this machine alone (`ci.test.ts`).
/** @type {import('@fastly/compute-js-static-publish').StaticPublishRc} */
const rc = {
	storageMode: "kv-store",
	kvStore: {
		kvStoreName: "bartok-pages-tests-files",
	},
	defaultCollectionName: "live",
	publishId: "default",
	// One place for both renderers: the tests publish the one that they are
	// about to ask.
	staticPublisherWorkingDir: "./dist/fastly-static-publisher",
};

export default rc;
