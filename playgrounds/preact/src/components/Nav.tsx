import { Link } from "@bartokjs/preact";

export function Nav() {
	return (
		<nav>
			<ul>
				<li>
					<Link href="/">Home</Link>
				</li>
				<li>
					<Link href="/todo">Todo</Link>
				</li>
				<li>
					<Link href="/members">Members</Link>
				</li>
				<li>
					<Link href="/lazy">Lazy</Link>
				</li>
				<li>
					<Link href="/markup">Markup</Link>
				</li>
				<li>
					<Link href="/nowhere">Nowhere</Link>
				</li>
			</ul>
		</nav>
	);
}
