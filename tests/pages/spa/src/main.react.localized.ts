import { start } from "@bartokjs/pages/client";
import { find, renderer, routes } from "./routes.react.localized.client.gen.ts";

void start({ routes, find, renderer });
