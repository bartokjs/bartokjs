import { start } from "@bartokjs/pages/client";
import { find, renderer, routes } from "./routes.client.gen.ts";

// Hydrates the page that the server rendered.
void start({ routes, find, renderer });
