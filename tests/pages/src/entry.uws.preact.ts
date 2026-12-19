// The app that was built, on uWebSockets.js: a server that listens by
// itself, on `PORT`, through the `serve()` of `@bartokjs/uwebsockets`.
import { serve } from "@bartokjs/uwebsockets";
import { withFiles } from "./files.ts";
import { pages } from "./routes.preact.gen.ts";

serve(withFiles(pages, import.meta.url), {
	hostname: "localhost",
	port: Number(process.env.PORT ?? 3000),
});
