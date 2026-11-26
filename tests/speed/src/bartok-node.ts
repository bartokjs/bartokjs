import { createServer } from "node:http";
import { createNodeListener } from "@bartokjs/bartok/node";
import { app } from "./bartok-common.ts";

createServer(createNodeListener(app.createHandler())).listen(3000);
