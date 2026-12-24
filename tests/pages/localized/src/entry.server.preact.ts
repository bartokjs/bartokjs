import { pages } from "./routes.preact.gen.ts";
import { server } from "./server.ts";

export default server(pages, import.meta.url);

if (import.meta.hot) {
	import.meta.hot.accept();
}
