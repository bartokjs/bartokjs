// The fixture of the form reader on Deno: see `fixture-main.ts`.
import { serve } from "../serve/serve-deno.ts";
import { main } from "./fixture-main.ts";

void main(serve, "deno");
