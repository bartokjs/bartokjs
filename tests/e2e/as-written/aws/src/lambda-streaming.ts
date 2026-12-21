// "A function that streams" of the page.
import { createStreamingLambdaHandler } from "bartokjs/aws-lambda";
import { app } from "./app.ts";

export const handler = createStreamingLambdaHandler(app.createHandler());
