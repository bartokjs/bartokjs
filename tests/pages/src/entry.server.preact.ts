import { pages } from "./routes.preact.gen.ts";
import { server } from "./server.ts";

export default server(pages);

if (import.meta.hot) {
	import.meta.hot.accept();
}
