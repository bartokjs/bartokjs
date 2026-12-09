// The adapter for Node with everything that the adapters for the other
// runtimes are tested with.
import { describeFetchAdapter } from "../adapter-fetch/suite.ts";

describeFetchAdapter({
	title: "the adapter for Node, with the suite of the adapters",
	adapter: "node-http",
	command: "node",
	args: [new URL("fixture.ts", import.meta.url).pathname],
	// Node's parser refuses a byte above ASCII in a request line. The
	// adapter refuses a target that is a whole URL of another host than the
	// request's, and takes the path of one that has the request's.
	refuses: [
		"bytes above ASCII in the path",
		"an absolute target of another host",
	],
	// A server of Node that nothing listens for a `CONNECT` on closes its
	// connection.
	dropsConnect: true,
	// The request is Node's, which is no `Request`.
	noRequestOfItsOwn: true,
});
