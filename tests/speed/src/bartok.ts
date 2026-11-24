import { createServer } from "node:http";
import { createNodeListener } from "@bartokjs/bartok/node";
import { handler } from "./bartok-common.ts";

createServer(createNodeListener(handler)).listen(3000);
