import { createServer } from "node:http";
import { createNodeListener } from "@bartokjs/bartok/node";
import { unsafeApp } from "./bartok-common.ts";

createServer(createNodeListener(unsafeApp.createHandler())).listen(3000);
