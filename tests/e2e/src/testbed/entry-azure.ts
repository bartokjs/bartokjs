// A function of Azure Functions, in the Node.js programming model v4: one
// function that takes every path. A function has a disk, which has what
// was deployed with it.
import { app } from "@azure/functions";
import { createAzureHandler } from "bartokjs/azure-functions";
import { report } from "./app.ts";
import { appWithFiles } from "./with-files.ts";

// With HTTP streams a response is sent as it is written, and a request's
// body is read as it comes. Without them both go whole.
if (process.env.AZURE_HTTP_STREAMS === "1") {
	app.setup({ enableHttpStream: true });
}

// How many proxies are in front, where it is deployed.
const proxies = Number(process.env.TRUST_PROXY ?? 0);

app.http("app", {
	methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
	authLevel: "anonymous",
	route: "{*path}",
	handler: createAzureHandler(
		appWithFiles.createHandler({ onUnhandledError: report }),
		{ ...(proxies > 0 && { proxy: proxies }) },
	),
});
