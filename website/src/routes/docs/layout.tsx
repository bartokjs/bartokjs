import { pagePathOf } from "@bartokjs/pages";
import { Link } from "@bartokjs/preact";
import type { ComponentChildren } from "preact";
import { contentsAt } from "../../docs.server.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["docs/layout"];

// The links beside a page are those of its documentation's contents page,
// or of the contents page of its own folder (the reference).
export async function serverLoad(ctx: Level["ctx"]) {
	return { contents: await contentsAt(pagePathOf(ctx.request)) };
}

export default function DocsLayout(
	props: Level["props"] & { children: ComponentChildren },
) {
	const { contents } = props;

	return (
		<div class="docs">
			<nav class="contents" aria-label="Contents">
				{contents && (
					<>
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
					</>
				)}
			</nav>
			{props.children}
		</div>
	);
}
