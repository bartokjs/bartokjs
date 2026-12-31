import { start } from "@bartokjs/pages/client";
import {
	find,
	hooks,
	renderer,
	routes,
	services,
} from "./routes.client.gen.ts";

// The page that the server rendered becomes a page of the browser.
void start({ routes, find, renderer, hooks, services });
