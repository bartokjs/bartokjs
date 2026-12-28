import assert from "node:assert/strict";
import { test } from "node:test";
import { createFetchHandler } from "bartokjs/fetch";
import { app } from "./app.ts";

// The app as a function from a `Request` to a `Response`: nothing listens.
const handle = createFetchHandler(app);

test("greets by name", async () => {
	const response = await handle(new Request("http://localhost/hello/ada"));

	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { hello: "ada" });
});

test("answers a path without a route with a 404", async () => {
	const response = await handle(new Request("http://localhost/nope"));

	assert.equal(response.status, 404);
});
