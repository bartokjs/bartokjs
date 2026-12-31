import { start } from "@bartokjs/pages/client";
import {
	find,
	hooks,
	renderer,
	routes,
	services,
} from "./routes.preact.localized.client.gen.ts";

void start({ routes, find, renderer, hooks, services });
