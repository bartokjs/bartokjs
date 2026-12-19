import { pages } from "./routes.preact.gen.ts";
import { server } from "./server.ts";

const app = server(pages, import.meta.url);

export default app.listener;

if (import.meta.hot) {
	// Two edits in a row (a new page is two: the page, and the routes that
	// are written for it) can end the server of this module without the
	// module being run again: Vite then calls with the module that it has,
	// which is this one, and its server is started again. Without this the
	// app that listens by itself (`APP_PORT`) is gone after such an edit.
	import.meta.hot.accept((again) => {
		if (again?.default === app.listener) app.listen();
	});
	import.meta.hot.dispose(() => app.close());
}
