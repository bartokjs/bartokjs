import { createBunHandler } from "@bartokjs/bartok/bun";
import { app } from "./bartok-router-common.ts";

// Bartok's router behind its adapter for Bun's own server.
Bun.serve({ port: 3000, fetch: createBunHandler(app.createHandler()) });
