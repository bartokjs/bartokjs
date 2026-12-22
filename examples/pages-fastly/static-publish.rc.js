/** @type {import('@fastly/compute-js-static-publish').StaticPublishRc} */
const rc = {
	storageMode: "kv-store",
	kvStore: {
		kvStoreName: "bartok-pages-example-files",
	},
	defaultCollectionName: "live",
	publishId: "default",
	staticPublisherWorkingDir: "./static-publisher",
};

export default rc;
