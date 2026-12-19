// The app that was built, as a function of AWS Lambda, which sends the
// client's files too. Two handlers, for a function to name one of: the
// first answers with a whole response, the second is for a function URL
// that streams (`RESPONSE_STREAM`).
import {
	createLambdaHandler,
	createStreamingLambdaHandler,
} from "bartokjs/aws-lambda";
import { withFiles } from "./files.ts";
import { pages } from "./routes.preact.gen.ts";

const app = withFiles(pages, import.meta.url);

export const handler = createLambdaHandler(app);
export const streamed = createStreamingLambdaHandler(app);
