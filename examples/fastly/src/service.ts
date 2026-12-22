import { createFastlyListener } from "bartokjs/fastly";
import { app } from "./app.ts";

addEventListener("fetch", createFastlyListener(app.createHandler()));
