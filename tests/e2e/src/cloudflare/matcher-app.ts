// The app of the tests of a route matcher that was written when the
// program was built (`matcher.test.ts`): the test writes the matcher from
// it, and the worker answers with both.
import { bartok, json, text } from "bartokjs";

export const app = bartok()
	.get("/", () => text("home"))
	.get("/users/{id}", (ctx) => json({ user: ctx.params.id }))
	.post("/users", () => json({ made: true }, { status: 201 }))
	.get("/files{+rest}.json", (ctx) => json({ file: ctx.params.rest }))
	.get("/code-from-strings", () => {
		// Refused in a worker: so nothing of the matcher was made from one.
		try {
			return json((new Function("return 1") as () => number)() === 1);
		} catch {
			return json(false);
		}
	});
