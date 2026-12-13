// The fixture of WebSockets on Deno: see `fixture-main.ts`.
import { serve } from "../../bartok/src/serve/serve-deno.ts";
import { main } from "./fixture-main.ts";

void main(serve, "deno");
