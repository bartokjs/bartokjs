// A function of AWS Lambda that answers with a whole response: for a
// function URL, and for an HTTP API of API Gateway. A function has a disk,
// which has what was deployed with it: `public` goes beside this file.
import { createLambdaHandler } from "@bartokjs/bartok/aws-lambda";
import { report } from "./app.ts";
import { appWithFiles } from "./with-files.ts";

export const handler = createLambdaHandler(
	appWithFiles.createHandler({ onUnhandledError: report }),
);
