// The app that was built, as a function of Azure Functions, which sends
// the client's files too: one function for every path and method, in the
// programming model v4 for Node.js. `AZURE_HTTP_STREAMS` turns HTTP streams
// on, without which the host has all of a response before it sends any.
import { app as azure } from "@azure/functions";
import { createAzureHandler } from "bartokjs/azure-functions";
import { withFiles } from "./files.ts";
import { pages } from "./routes.preact.gen.ts";

if (process.env.AZURE_HTTP_STREAMS === "1") {
	azure.setup({ enableHttpStream: true });
}

azure.http("app", {
	methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
	authLevel: "anonymous",
	route: "{*path}",
	handler: createAzureHandler(withFiles(pages, import.meta.url)),
});
