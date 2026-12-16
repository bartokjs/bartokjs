// The fixture of `serve()`: what the core's own servers are checked with
// (`packages/bartok/src/serve/fixture-main.ts`), and with `own`, what only
// this one has.
import { main, runChecks } from "../../bartok/src/serve/fixture-main.ts";
import { own, serveFn } from "./fixture-serve-checks.ts";

if (process.argv[2] === "own") {
	void runChecks(own, serveFn, "uwebsockets");
} else {
	// The library reads the key and the certificate from the files itself.
	void main(serveFn, "uwebsockets", (files) => ({
		options: {
			tls: { key_file_name: files.keyFile, cert_file_name: files.certFile },
		},
	}));
}
