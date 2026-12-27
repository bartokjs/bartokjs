import { markup, redirect, refused, serverMutation } from "@bartokjs/pages";
import type { StandardSchema } from "bartokjs";
import { MADE } from "./markup-content.ts";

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

// A number of any kind, the four that JSON has no notation for among them:
// devalue writes each of those as a bare number when it is the whole value.
const AnyNumber: StandardSchema<number> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: (value) =>
			typeof value === "number"
				? { value }
				: { issues: [{ message: "A number is needed" }] },
	},
};

export const name = serverMutation(AnyNumber, (_ctx, input) =>
	Object.is(input, -0) ? "-0" : String(input),
);

export const decline = serverMutation(() => refused(409, "Not today"));

export const leave = serverMutation(() => redirect("/redirect/target"));

// HTML that the browser shows as it is (`markup()`): what a function
// answers has the HTML itself.
export const made = serverMutation(() => ({ html: markup(MADE) }));
