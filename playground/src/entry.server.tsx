import { createServer } from "node:http";
import { bartok } from "@bartokjs/bartok";
import TodoPage from "./routes/todo/(todo).page.tsx";
import Home from "./routes/(home).page.tsx";
import { createNodeListener } from "@bartokjs/bartok/node";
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

const listener = createNodeListener(app.createHandler());

export default listener;

if (import.meta.env.COMMAND === "build") {
	createServer(listener).listen(3000, () => {
		// eslint-disable-next-line no-console
		console.log("Server is running on http://localhost:3000");
	});
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
