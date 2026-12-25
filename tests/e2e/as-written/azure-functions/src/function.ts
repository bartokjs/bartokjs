// The function of `packages/bartokjs/docs/azure-functions.md`, as the page
// has it: Azure's worker for Node.js imports this file, which package.json
// names as `main`.
import { app as azure } from "@azure/functions";
import { createAzureHandler } from "bartokjs/azure-functions";
import { appWithFiles } from "./app.ts";

azure.setup({ enableHttpStream: true });

azure.http("app", {
	methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
	authLevel: "anonymous",
	route: "{*path}",
	handler: createAzureHandler(appWithFiles.createHandler(), { proxy: 1 }),
});
