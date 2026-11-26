import { createBunHandler } from "@bartokjs/bartok/bun";
import { unsafeApp } from "./bartok-common.ts";

Bun.serve({ port: 3000, fetch: createBunHandler(unsafeApp.createHandler()) });
