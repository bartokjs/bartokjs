import { serverQuery } from "@bartokjs/pages";
import type { StandardSchema } from "bartokjs";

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

// Behind the root layout, as a module outside the folder of the pages is.
// Asked with a GET, at an address of what it is called with.
export const shout = serverQuery(Text, (_ctx, input) => ({
	said: input.text.toUpperCase(),
	length: input.text.length,
	at: new Date(0),
}));

// Called with nothing: one address.
export const motto = serverQuery(() => "Festina lente");
