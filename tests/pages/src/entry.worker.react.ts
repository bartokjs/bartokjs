import { pages } from "./routes.react.gen.ts";
import { worker } from "./worker.ts";

export default worker(pages);
