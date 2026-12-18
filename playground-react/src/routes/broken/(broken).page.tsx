import { Suspense } from "react";
import { chain } from "bartokjs";
import type { HeadOf } from "@bartokjs/pages";
import type { RenderOptions } from "@bartokjs/react";

// Sent whole, the page fails of what goes wrong in a part of it: a crawler
// is not given a fallback to keep. What the app said of the rest stays.
export const serverHooks = chain<{ renderOptions: RenderOptions }>().refine(
	"renderOptions",
	(ctx): RenderOptions => ({ ...ctx.renderOptions, failOnSuspenseError: true }),
);

export const head: HeadOf = { title: "Broken | Pages with React" };

// Throws where there is no document: on the server, and not in the browser.
function OnlyInTheBrowser() {
	if (typeof document === "undefined") {
		throw new Error("This part is not rendered on the server");
	}

	return <p id="broken">This part was rendered in the browser.</p>;
}

/**
 * A page of which a part goes wrong on the server. The server says so
 * (its log has the error) and sends the page with the fallback where the
 * part would be, and React in the browser renders the part itself.
 *
 * A page that is sent whole, to a crawler, would be the same. This one
 * says otherwise in its hook: it is an error of the server then.
 */
export default function BrokenPage() {
	return (
		<main>
			<h1>Broken</h1>
			<p>This part is fine.</p>
			<Suspense fallback={<p id="fallback">Not here yet…</p>}>
				<OnlyInTheBrowser />
			</Suspense>
		</main>
	);
}
