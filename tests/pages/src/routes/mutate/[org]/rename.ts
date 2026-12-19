import { refused, serverMutation } from "@bartokjs/pages";
import type { StandardSchema } from "bartokjs";
import type { Levels } from "../../../routes.react.gen.ts";

const Name: StandardSchema<{ name: string }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const name = (value as { name?: unknown } | undefined)?.name;
			return typeof name === "string"
				? { value: { name } }
				: { issues: [{ message: "A name is needed", path: ["name"] }] };
		},
	},
};

// Behind the layout of this folder: its context is what the layout's
// before-load left, and the organisation is the one of the page that
// calls.
export const rename = serverMutation(
	Name,
	(ctx: Levels["mutate/[org]/layout"]["ctx"], input) =>
		ctx.locals.role === "owner"
			? { org: ctx.params.org, name: input.name }
			: refused(403, "Owners only"),
);
