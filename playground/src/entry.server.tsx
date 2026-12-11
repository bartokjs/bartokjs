import { bartok } from "@bartokjs/bartok";
import { createNodeListener, serve } from "@bartokjs/bartok/node";
import { page } from "./lib/page.tsx";

// TODO: Static server

// if (import.meta.env.COMMAND === "build") {
// 	// Serve client assets in production
// 	app.use(express.static("dist/client"));
// }

const app = bartok()
	.use(page("/", () => import("./routes/(home).page.tsx")))
	.use(
		page(
			"/todo",
			() => import("./routes/todo/(todo).page.tsx"),
			() => import("./routes/todo/(todo).data.ts"),
		),
	);

const handler = app.createHandler();

// What vavite puts into Vite's dev server.
export default createNodeListener(handler);

// Built, it listens by itself.
if (import.meta.env.COMMAND === "build") {
	serve(handler, { port: 3000 });
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
