import { bartok, json, text } from "bartokjs";

// The app is in a module of its own, without the server: a test imports
// it and sends it requests without a port, and so does the entry file of
// another platform.
export const app = bartok()
	.get("/", () => text("Hello, world!"))
	.get("/hello/{name}", (ctx) => json({ hello: ctx.params.name }));
