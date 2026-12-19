import { redirect, refused, serverMutation } from "@bartokjs/pages";
import type { StandardSchema } from "bartokjs";

// Two numbers. What comes over the network is neither before this says so.
const Numbers: StandardSchema<{ a: number; b: number }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const given = (value ?? {}) as { a?: unknown; b?: unknown };
			const issues = (["a", "b"] as const)
				.filter((key) => typeof given[key] !== "number")
				.map((key) => ({ message: "A number is needed", path: [key] }));
			return issues.length > 0
				? { issues }
				: { value: { a: given.a as number, b: given.b as number } };
		},
	},
};

// Behind the root layout, as a module outside the folder of the pages is:
// any page can call these.
export const add = serverMutation(Numbers, (_ctx, input) => ({
	sum: input.a + input.b,
	// What JSON has no notation for.
	at: new Date(0),
}));

export const decline = serverMutation(() => refused(409, "Not today"));

export const leave = serverMutation(() => redirect("/redirect/target"));
