import { bartok } from "@bartokjs/bartok";
import TodoPage from "./routes/todo/(todo).page.tsx";
import Home from "./routes/(home).page.tsx";
import { createNodeListener, serve } from "@bartokjs/bartok/node";
import { jsx } from "./lib/jsx-response.ts";
import { App } from "./App.tsx";
import { readAllTodos } from "./crud.ts";

// TODO: Static server

// if (import.meta.env.COMMAND === "build") {
// 	// Serve client assets in production
// 	app.use(express.static("dist/client"));
// }

const app = bartok()
	.get("/", () =>
		jsx(
			<App>
				<Home />
			</App>,
		),
	)
	.get("/todo", () =>
		jsx(
			<App>
				<TodoPage todos={readAllTodos()} />
			</App>,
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
