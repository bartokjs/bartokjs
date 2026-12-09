// The app with the files of `public`, for the platforms that have a disk.
// Elsewhere the files of a site are the platform's to serve, before the app
// is asked.
import { bartok } from "@bartokjs/bartok";
import { serveStatic } from "@bartokjs/bartok/static";
import { app } from "./app.ts";

export const appWithFiles = bartok()
	.use(app)
	.use(serveStatic(new URL("./public", import.meta.url)));
