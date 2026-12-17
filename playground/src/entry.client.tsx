import { start } from "./lib/browser.ts";
import { find, routes } from "./routes.client.gen.ts";

// The page that the server rendered becomes a page of the browser.
void start({ routes, find });
