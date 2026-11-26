import { createBunHandler } from "@bartokjs/bartok/bun";
import { app } from "./bartok-common.ts";

Bun.serve({ port: 3000, fetch: createBunHandler(app.createHandler()) });
