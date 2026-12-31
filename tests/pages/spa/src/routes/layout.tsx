import type { ReactNode } from "react";
import { Link } from "@bartokjs/react";

// Nothing renders this on a server, so it can read what only a browser has
// while it is imported.
// oxlint-disable-next-line ssr-friendly/no-dom-globals-in-module-scope -- What the app is here to try.
const BORN_IN = document.contentType;

export const head = { title: "The app" };

export default function Layout(props: { children: ReactNode }) {
	return (
		<div id="layout" data-born-in={BORN_IN}>
			<nav>
				<Link id="to-home" href="/">
					Home
				</Link>
				<Link id="to-user" href="/users/7">
					User 7
				</Link>
				<Link id="to-book" href="/books/7">
					Book 7
				</Link>
				<Link id="to-no-book" href="/books/0">
					Book 0
				</Link>
				<Link id="to-other-book" href="/books/9">
					Book 9
				</Link>
				<Link id="to-private" href="/private">
					Private
				</Link>
				<Link id="to-nowhere" href="/no/such/page">
					Nowhere
				</Link>
			</nav>
			{props.children}
		</div>
	);
}
