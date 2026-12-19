import type { ReactNode } from "react";
import type { BoundaryProps } from "@bartokjs/pages";
import { Link } from "@bartokjs/react";

// A layout of pages that the browser renders, all of them (`mode` of
// `fsRoutes()` in `vite.config.ts`). So it reads what only a browser has
// while it is imported: the server's copy of the module has neither the
// components nor what only they use, and a server that had this line
// would not start.
// eslint-disable-next-line ssr-friendly/no-dom-globals-in-module-scope -- What the layout is here to try.
const BORN_IN = document.contentType;

export const head = { title: "Client" };

export const boundaryHead = (props: BoundaryProps) => ({
	title: `Refused ${props.status}`,
});

export function Boundary(props: BoundaryProps) {
	return (
		<main>
			<h1 data-born-in={BORN_IN}>
				Refused: {props.status} {String(props.data)}
			</h1>
		</main>
	);
}

export default function ClientLayout(props: { children: ReactNode }) {
	return (
		<section id="client-layout" data-born-in={BORN_IN}>
			<nav>
				<Link id="to-client" href="/client">
					Without data
				</Link>
				<Link id="to-data" href="/client/data?name=Ada">
					With data
				</Link>
				<Link id="to-home" href="/">
					Home
				</Link>
			</nav>
			{props.children}
		</section>
	);
}
