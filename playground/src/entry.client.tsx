import { hydrate } from "preact";
import { App } from "./App.tsx";

async function render() {
	const root = document.getElementById("root");
	if (!root) {
		throw new Error("Root container not found");
	}

	const propsScript = document.getElementById("props");
	if (!propsScript) {
		throw new Error("Dana not found");
	}

	const initialProps = JSON.parse(propsScript.textContent);

	// Tiny, crappy router
	const importer = {
		"/": () =>
			import("./routes/(home).page.tsx").then(({ default: HomePage }) => (
				<HomePage {...initialProps} />
			)),
		"/todo": () =>
			import("./routes/todo/(todo).page.tsx").then(({ default: TodoPage }) => (
				<TodoPage {...initialProps} />
			)),
	}[window.location.pathname];

	if (!importer) {
		throw new Error(`No page found for ${window.location.pathname}`);
	}

	const content = await importer();

	// eslint-disable-next-line no-console
	console.log("Rendering", content);

	hydrate(<App>{content}</App>, root);
}

void render();
