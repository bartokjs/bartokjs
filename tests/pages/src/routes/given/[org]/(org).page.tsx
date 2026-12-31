import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["given/[org]/(org).page"];

// The page's address as the browser has it, for a document and for a
// request for the page's data alike, and nothing of the locals on the
// request's context.
export function serverLoad({ ctx, params, url, locals }: Level["serverLoad"]) {
	return {
		at: url.pathname + url.search,
		page: `${params.org} of the ${locals.tenant} tenant`,
		onContext: "locals" in ctx,
	};
}

export default function GivenOrgPage(props: Level["props"]) {
	return (
		<main>
			<h1>{`The organization ${props.orgName}`}</h1>
			<p id="given-page">{`The page was given ${props.page} at ${props.at}`}</p>
			<p id="given-context">
				{props.onContext ? "Locals on the context" : "No locals on the context"}
			</p>
		</main>
	);
}
