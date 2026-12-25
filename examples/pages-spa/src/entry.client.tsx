import { start } from "@bartokjs/pages/client";
import { find, hooks, renderer, routes } from "./routes.client.gen.ts";

// Renders the page of the browser's address.
void start({ routes, find, renderer, hooks });
