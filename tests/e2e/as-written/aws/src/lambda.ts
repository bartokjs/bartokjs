// "A function" of the page, with the files of "Files".
import { bartok } from "bartokjs";
import { createLambdaHandler } from "bartokjs/aws-lambda";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";

const appWithFiles = bartok()
	.use(app)
	.use(serveStatic(new URL("./public", import.meta.url)));

export const handler = createLambdaHandler(appWithFiles.createHandler());
