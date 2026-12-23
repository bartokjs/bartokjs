import { start } from "@bartokjs/pages/client";
import { find, renderer, routes } from "./routes.react.client.gen.ts";

void start({ routes, find, renderer });
