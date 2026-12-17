import type { ComponentChildren } from "preact";
import { refused, type BoundaryProps } from "../../lib/index.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["members/layout"];

// There is no login here: a name in the query string is the member.
export function serverBeforeLoad(ctx: Level["before"]) {
	const name = new URLSearchParams(ctx.request.queryString).get("as");
	if (!name) return refused(401);
	return { member: { name } };
}

export function serverLoad(ctx: Level["ctx"]) {
	return { greeting: `Hello, ${ctx.locals.member.name}` };
}

export default function MembersLayout(
	props: Level["props"] & { children: ComponentChildren },
) {
	return (
		<section>
			<p>{props.greeting}</p>
			{props.children}
		</section>
	);
}

export function Boundary({ status }: BoundaryProps) {
	if (status !== 401) return <main>Something went wrong.</main>;

	return (
		<main>
			<h1>Access denied</h1>
			<p>
				Please log in: <a href="/members?as=ada">as Ada</a>.
			</p>
		</main>
	);
}
