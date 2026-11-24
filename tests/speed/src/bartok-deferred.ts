import { createServer } from "node:http";
import { setImmediate } from "node:timers";
import { createNodeListener } from "@bartokjs/bartok/node";
import { handler } from "./bartok-common.ts";

const listener = createNodeListener(handler);

// Handles each request one turn of the event loop later, as Polka and some
// other frameworks do. With many connections that send one request at a time,
// this raises throughput by a tenth or more, which is what this benchmark
// measures. It is slower with few connections and with pipelined requests,
// where it also costs garbage collection time. This entry is here to show how
// much of a lead in these tables can come from that alone; Bartok does not
// offer it as an option.
createServer((req, res) => {
	setImmediate(listener, req, res);
}).listen(3000);
