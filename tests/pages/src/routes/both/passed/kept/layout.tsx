import type { ReactNode } from "react";
import type { Levels } from "../../../../routes.react.gen.ts";

type Level = Levels["both/passed/kept/layout"];

// Something of the server above the page, so that the page has data
// there: a request for it that names the page as declined has to go on to
// the next page's.
export function serverBeforeLoad({ ctx }: Level["serverBeforeLoad"]) {
	return { keeper: ctx.request.method };
}

export default function KeptLayout(props: { children: ReactNode }) {
	return <section id="kept-layout">{props.children}</section>;
}
