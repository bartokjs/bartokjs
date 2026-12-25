// The app that was built, as a function of Cloud Run, which sends the
// client's files too: the listener of the Node adapter, registered with
// Google's Functions Framework, which has read the body of a request
// before it calls the function.
import { http } from "@google-cloud/functions-framework";
import { createNodeListener } from "bartokjs/node";
import { withFiles } from "./files.ts";
import { pages } from "./routes.preact.gen.ts";

http("app", createNodeListener(withFiles(pages, import.meta.url)));
