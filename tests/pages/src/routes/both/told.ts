import { serverQuery } from "@bartokjs/pages";
import type { StandardSchema } from "bartokjs";
import { parentOf } from "bartokjs/fetch";
import type { Levels } from "../../routes.react.gen.ts";

const Text: StandardSchema<{ text: string }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const text = (value as { text?: unknown } | undefined)?.text;
			return typeof text === "string"
				? { value: { text } }
				: { issues: [{ message: "A text is needed", path: ["text"] }] };
		},
	},
};

/**
 * A query that says who asked it: the server, with a request into the
 * app, or the browser. A load of both sides calls it on either.
 */
export const told = serverQuery(
	Text,
	(ctx: Levels["layout"]["ctx"], input) => ({
		said: input.text.toUpperCase(),
		at: new Date(0),
		from: parentOf(ctx.request) ? "the server" : "the browser",
	}),
);
