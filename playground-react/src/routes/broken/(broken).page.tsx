import { Suspense } from "react";
import { useHead } from "@bartokjs/react";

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
 * part would be, and React in the browser renders the part itself. A page
 * that is sent whole, to a crawler, is the same: one that runs no scripts
 * has the fallback there.
 */
export default function BrokenPage() {
	useHead({ title: "Broken | Pages with React" });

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
