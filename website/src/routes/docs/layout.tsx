import { pagePathOf } from "@bartokjs/pages";
import { Link, useLocation } from "@bartokjs/preact";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { contentsAt } from "../../docs.server.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["docs/layout"];

// The links beside a page are those of its documentation's contents page,
// or of the contents page of its own folder (the reference).
export async function serverLoad({ ctx }: Level["serverLoad"]) {
	return { contents: await contentsAt(pagePathOf(ctx.request)) };
}

export default function DocsLayout(
	props: Level["props"] & { children: ComponentChildren },
) {
	const { contents } = props;

	// In a narrow window the links are above the page, behind a button, so
	// that a page begins with its own text. They are open for the page that
	// the reader opened them on, and so closed again on the next one.
	const { pathname } = useLocation().current;
	const [openAt, setOpenAt] = useState<string>();
	const open = openAt === pathname;

	return (
		<div class="docs">
			<nav class="contents" aria-label="Contents">
				{contents && (
					<button
						type="button"
						class="contents-toggle"
						aria-expanded={open}
						aria-controls="contents-links"
						onClick={() => setOpenAt(open ? undefined : pathname)}
					>
						Contents
					</button>
				)}
				{contents && (
					<div class="contents-links" id="contents-links">
						{contents.up && (
							<p>
								<Link href={contents.up.href}>← {contents.up.title}</Link>
							</p>
						)}
						<p>
							<Link href={contents.href}>
								<strong>{contents.name}</strong>
							</Link>
						</p>
						{contents.groups.map((group) => (
							<section key={group.title}>
								{group.title !== undefined && <h2>{group.title}</h2>}
								<ul>
									{group.links.map((link) => (
										<li key={link.href}>
											<Link href={link.href}>{link.title}</Link>
											{link.pages && (
												<ul>
													{link.pages.map((page) => (
														<li key={page.href}>
															<Link href={page.href}>{page.title}</Link>
														</li>
													))}
												</ul>
											)}
										</li>
									))}
								</ul>
							</section>
						))}
					</div>
				)}
			</nav>
			{props.children}
		</div>
	);
}
