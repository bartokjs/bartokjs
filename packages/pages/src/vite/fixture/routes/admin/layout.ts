import { h } from "preact";
import { refused, type BoundaryProps } from "../../../../index.ts";
import type { Levels } from "../../routes.gen.ts";

// A layout without a component: a before-load and a boundary for the pages
// of its folder. Its before-load is the outermost, so it makes `locals`.
export function serverBeforeLoad(ctx: Levels["admin/layout"]["before"]) {
	const name = ctx.request.headers.get("x-user");
	if (!name) return refused(401, { site: ctx.site });
	return { user: { name } };
}

export function Boundary({ status, data }: BoundaryProps) {
	const { site } = data as { site: string };
	return h("main", { id: "denied" }, `${status} at ${site}`);
}
