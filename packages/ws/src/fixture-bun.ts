// The fixture of WebSockets on Bun: see `fixture-main.ts`.
import { serve } from "../../bartokjs/src/serve/serve-bun.ts";
import { main } from "./fixture-main.ts";

void main(serve, "bun");
