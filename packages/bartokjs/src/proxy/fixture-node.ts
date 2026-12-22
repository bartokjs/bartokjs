// The fixture of the proxy on Node: see `fixture-main.ts`.
import { serve } from "../serve/serve-node.ts";
import { main } from "./fixture-main.ts";
import { proxy } from "./proxy-node.ts";

void main(serve, "node", proxy);
