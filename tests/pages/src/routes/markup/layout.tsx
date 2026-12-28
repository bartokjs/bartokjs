import type { ReactNode } from "react";
import { markup } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import { FOOTER } from "../../markup-content.ts";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["markup/layout"];

// The same HTML for every page under it: the element is left as it is
// from one of them to the next.
export function serverLoad() {
	return { footer: markup(FOOTER) };
}

export default function MarkupLayout(
	props: Level["props"] & { children: ReactNode },
) {
	return (
		<>
			{props.children}
			<Markup id="footer" value={props.footer} />
		</>
	);
}
