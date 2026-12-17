import { loaded } from "../../lib/index.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["members/(members).page"];

export function serverLoad(ctx: Level["ctx"]) {
	return loaded(
		{ since: new Date(Date.UTC(2026, 11, 17)), name: ctx.locals.member.name },
		{ common: { section: "Members" } },
	);
}

export default function MembersPage(props: Level["props"]) {
	return (
		<main>
			<h1>Members</h1>
			<p>
				{props.name}, a member since {props.since.toISOString().slice(0, 10)}.
			</p>
		</main>
	);
}
