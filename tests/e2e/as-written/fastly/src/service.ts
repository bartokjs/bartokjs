// The entry of the page, behind the polyfill that the page names for what
// needs an `AbortController`.
import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only";
import { createFastlyListener } from "bartokjs/fastly";
import { app } from "./app.ts";

addEventListener("fetch", createFastlyListener(app.createHandler()));
