import { pages } from "./routes.preact.gen.ts";
import { server } from "./server.ts";

// Where the app listens by itself in development (`APP_PORT`), the server
// that this module's last run started still has the port. It is closed
// here, and not in a `dispose`: Vite runs every module again without
// calling one when it reloads in full, and what is kept in
// `import.meta.hot.data` is there after that too.
const last = import.meta.hot?.data.app as ReturnType<typeof server> | undefined;
await last?.close();

const app = server(pages, import.meta.url);

export default app.listener;

if (import.meta.hot) {
	import.meta.hot.data.app = app;
	import.meta.hot.accept();
}
