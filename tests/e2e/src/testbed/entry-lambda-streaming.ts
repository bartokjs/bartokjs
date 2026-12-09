// A function of AWS Lambda whose response is streamed: for a function URL
// with the invoke mode `RESPONSE_STREAM`.
import { createStreamingLambdaHandler } from "@bartokjs/bartok/aws-lambda";
import { report } from "./app.ts";
import { appWithFiles } from "./with-files.ts";

export const handler = createStreamingLambdaHandler(
	appWithFiles.createHandler({ onUnhandledError: report }),
);
