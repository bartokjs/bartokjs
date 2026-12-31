import type { ReactNode } from "react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["books/layout"];

// A before-load of both sides, in an app that has one side: the browser
// runs it every time, before the load under it, which has what it
// returns.
export function beforeLoad(c: Level["beforeLoad"]) {
	return { shelf: c.ctx ? "the server's" : "the browser's" };
}

// What the layout reads from the common data, which the load of the page
// under it sets: in an app without a server, a load of the browser is all
// that can.
export const common = { section: "Books" };

export default function BooksLayout(
	props: Level["props"] & { children: ReactNode },
) {
	return (
		<section id="books">
			<p id="section">{props.section}</p>
			{props.children}
		</section>
	);
}
