import type { ComponentChildren } from "preact";
import { members } from "../../auth.ts";
import type { BoundaryProps, NamedFailure } from "../../lib/index.ts";
import { Head } from "../../lib/preact/index.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["members/layout"];

// A plugin of Bartok, as any route would use it. What it answers a request
// with that it cannot name a user for is this level's failure.
export const serverHooks = members;

export function serverBeforeLoad(ctx: Level["before"]) {
	return { member: { name: ctx.user.name } };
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

export function Boundary({ data }: BoundaryProps) {
	if ((data as NamedFailure | undefined)?.name !== "unauthenticated") {
		return <main>Something went wrong.</main>;
	}

	return (
		<main>
			<Head title="Access denied | Rakkas demo" />
			<h1>Access denied</h1>
			<p>
				Please log in: <a href="/members?as=ada">as Ada</a>.
			</p>
		</main>
	);
}
