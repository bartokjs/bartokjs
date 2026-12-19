import { Link, LinkContainer } from "@bartokjs/react";

// What a CMS gave: links that nobody rendered as links of the app.
const html =
	`<p>Go to <a id="plain" href="/nav/b"><em>page B</em></a>, ` +
	`or to <a id="new-tab" href="/nav/b" target="_blank">B in a new tab</a>.</p>`;

export default function NavContentPage() {
	return (
		<main>
			<h1>Client-side navigation test page content</h1>
			<LinkContainer id="content" dangerouslySetInnerHTML={{ __html: html }} />
			<LinkContainer id="mixed">
				<Link id="own" href="/nav/b">
					B, by a link of the app
				</Link>
			</LinkContainer>
		</main>
	);
}
