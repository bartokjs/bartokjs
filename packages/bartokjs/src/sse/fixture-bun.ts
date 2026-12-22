// The fixture of server-sent events on Bun: see `fixture-main.ts`.
import { serve } from "../serve/serve-bun.ts";
import { main } from "./fixture-main.ts";

void main(serve, "bun");
