import { start } from "@bartokjs/pages/client";
import {
	find,
	hooks,
	renderer,
	routes,
	services,
} from "./routes.react.client.gen.ts";

void start({ routes, find, renderer, hooks, services });
