import { start } from "@bartokjs/pages/client";
import { find, renderer, routes } from "./routes.client.gen.ts";

// The page that the server rendered becomes a page of the browser.
void start({ routes, find, renderer });
