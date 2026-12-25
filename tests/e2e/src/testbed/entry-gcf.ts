// A function of Google's Functions Framework, which Cloud Run functions run
// a function in: the listener of the Node adapter, by the name that the
// framework is told as its target. The framework has read the body of the
// request by then, and left it on the request.
import { http } from "@google-cloud/functions-framework";
import { createNodeListener } from "bartokjs/node";
import { report } from "./app.ts";
import { appWithFiles } from "./with-files.ts";

// How many proxies are in front, where it is deployed: the listener reads
// no environment by itself, as `serve()` does.
const proxies = Number(process.env.TRUST_PROXY ?? 0);

http(
	"app",
	createNodeListener(appWithFiles.createHandler({ onUnhandledError: report }), {
		...(proxies > 0 && { proxy: proxies }),
	}),
);
