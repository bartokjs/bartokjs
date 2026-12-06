// The fixture of the disk storage on Node: see `fixture-main.ts`.
import { serve } from "../serve/serve-node.ts";
import { main } from "./fixture-main.ts";

void main(serve, "node");
