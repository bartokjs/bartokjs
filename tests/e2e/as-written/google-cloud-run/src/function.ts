// The function of `packages/bartokjs/docs/google-cloud-run.md`, as the page
// has it: Google's Functions Framework imports this file, which
// package.json names as `main`.
import { http } from "@google-cloud/functions-framework";
import { createNodeListener } from "bartokjs/node";
import { appWithFiles } from "./app.ts";

http("app", createNodeListener(appWithFiles.createHandler(), { proxy: 1 }));
