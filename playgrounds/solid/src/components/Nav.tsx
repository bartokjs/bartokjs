import { Link } from "../renderer/index.ts";

export function Nav() {
	return (
		<nav>
			<ul>
				<li>
					<Link href="/">Home</Link>
				</li>
				<li>
					<Link href="/slow">Slow</Link>
				</li>
				<li>
					<Link href="/held">Held</Link>
				</li>
				<li>
					<Link href="/guestbook">Guestbook</Link>
				</li>
				<li>
					<Link href="/broken">Broken</Link>
				</li>
				<li>
					<Link href="/crash">Crash</Link>
				</li>
				<li>
					<Link href="/client">Client</Link>
				</li>
				<li>
					<Link href="/nowhere">Nowhere</Link>
				</li>
			</ul>
		</nav>
	);
}
