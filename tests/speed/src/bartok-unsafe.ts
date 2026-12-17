// On the server of the runtime that this runs on: Node, Bun or Deno.
import { serve } from "bartokjs/serve";
import { unsafeApp } from "./bartok-common.ts";

serve(unsafeApp, { port: 3000, silent: true, gracefulShutdown: false });
