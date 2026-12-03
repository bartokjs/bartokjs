import { hydrate } from "preact";
import { App } from "./App.tsx";
import { readAllTodos } from "./crud.ts";

async function render() {
	const root = document.getElementById("root");
	if (!root) {
		throw new Error("Root container not found");
	}

	// Tiny, crappy router
	const importer = {
		"/": () =>
			import("./routes/(home).page.tsx").then(({ default: HomePage }) => (
				<HomePage />
			)),
		"/todo": () =>
			import("./routes/todo/(todo).page.tsx").then(({ default: TodoPage }) => (
				<TodoPage todos={readAllTodos()} />
			)),
	}[window.location.pathname];

	if (!importer) {
		throw new Error(`No page found for ${window.location.pathname}`);
	}

	const content = await importer();

	hydrate(<App>{content}</App>, root);
}

void render();
