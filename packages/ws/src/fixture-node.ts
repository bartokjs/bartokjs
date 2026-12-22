// The fixture of WebSockets on Node: see `fixture-main.ts`.
import { serve } from "../../bartokjs/src/serve/serve-node.ts";
import { main } from "./fixture-main.ts";

void main(serve, "node");
