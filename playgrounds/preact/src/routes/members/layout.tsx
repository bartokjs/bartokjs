import type { ComponentChildren } from "preact";
import { members } from "../../auth.ts";
import type {
	BoundaryHead,
	BoundaryProps,
	NamedFailure,
} from "@bartokjs/pages";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["members/layout"];

// A plugin of Bartok, as any route would use it. What it answers a request
// with that it cannot name a user for is this level's failure.
export const serverHooks = members;

export function serverBeforeLoad({ ctx }: Level["serverBeforeLoad"]) {
	return { member: { name: ctx.user.name } };
}

export function serverLoad({ locals }: Level["serverLoad"]) {
	return { greeting: `Hello, ${locals.member.name}` };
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

// The head of the page while the boundary is shown.
export const boundaryHead: BoundaryHead = ({ data }) =>
	(data as NamedFailure | undefined)?.name === "unauthenticated"
		? { title: "Access denied | Rakkas demo" }
		: { title: "Something went wrong | Rakkas demo" };

export function Boundary({ data }: BoundaryProps) {
	if ((data as NamedFailure | undefined)?.name !== "unauthenticated") {
		return <main>Something went wrong.</main>;
	}

	return (
		<main>
			<h1>Access denied</h1>
			<p>
				Please log in: <a href="/members?as=ada">as Ada</a>.
			</p>
		</main>
	);
}
