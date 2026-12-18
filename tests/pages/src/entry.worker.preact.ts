import { pages } from "./routes.preact.gen.ts";
import { worker } from "./worker.ts";

export default worker(pages);
