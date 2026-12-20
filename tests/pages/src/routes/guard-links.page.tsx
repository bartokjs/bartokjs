import { Link } from "@bartokjs/react";

const LINKS = [
	["none", "/guard"],
	["outer", "/guard?allow-outer"],
	["inner", "/guard?allow-inner"],
	["both", "/guard?allow-outer&allow-inner"],
	["rewrite", "/guard?allow-outer&rewrite"],
	["redirect", "/guard?allow-outer&redirect"],
	["member", "/conditional?member"],
	["visitor", "/conditional"],
	["shell-member", "/conditional/shell?member"],
	["shell-visitor", "/conditional/shell"],
	["back-member", "/conditional/back?member"],
	["back-visitor", "/conditional/back"],
] as const;

export default function GuardLinksPage() {
	return (
		<main>
			{LINKS.map(([id, href]) => (
				<p key={id}>
					<Link id={id} href={href}>
						{href}
					</Link>
				</p>
			))}
		</main>
	);
}
