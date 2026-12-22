// The fixture of `serve()` on Deno: see `fixture-main.ts`.
import { main } from "./fixture-main.ts";
import { serve } from "./serve-deno.ts";

void main(serve, "deno");
