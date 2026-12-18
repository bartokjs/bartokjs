import { pages } from "./routes.react.gen.ts";
import { server } from "./server.ts";

export default server(pages);

if (import.meta.hot) {
	import.meta.hot.accept();
}
