import { createLambdaHandler } from "bartokjs/aws-lambda";
import { app } from "./app.ts";

export const handler = createLambdaHandler(app.createHandler());
