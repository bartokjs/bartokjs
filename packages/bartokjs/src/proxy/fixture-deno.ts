// The fixture of the proxy on Deno: see `fixture-main.ts`.
import { serve } from "../serve/serve-deno.ts";
import { main } from "./fixture-main.ts";
import { proxy } from "./proxy.ts";

void main(serve, "deno", proxy);
