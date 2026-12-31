import type { ReactNode } from "react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["books/layout"];

// A before-load of both sides, in an app that has one side: the browser
// runs it every time, before the load under it, which has what it
// returns.
export function beforeLoad(c: Level["beforeLoad"]) {
	return { shelf: c.ctx ? "the server's" : "the browser's" };
}

export default function BooksLayout(props: { children: ReactNode }) {
	return <section id="books">{props.children}</section>;
}
