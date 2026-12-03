// The fixture of `serve()` on Bun: see `fixture-main.ts`.
import { main } from "./fixture-main.ts";
import { serve } from "./serve-bun.ts";

void main(serve, "bun");
