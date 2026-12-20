// The fixture of the proxy on Bun: see `fixture-main.ts`.
import { serve } from "../serve/serve-bun.ts";
import { main } from "./fixture-main.ts";
import { proxy } from "./proxy-bun.ts";

void main(serve, "bun", proxy);
