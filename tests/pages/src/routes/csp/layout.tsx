import type { ReactNode } from "react";
import { Link } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";
import "./csp.css";

// The pages under `/csp` are sent with a content security policy that lets
// nothing run or apply but what has the request's nonce (`src/shared.ts`).
// This layout has one of everything that such a policy can refuse in a
// head: an inline script, which counts its runs for the tests, an inline
// style, and, through the import above, the app's own CSS, which is styles
// in the document in development and a link to a file once built.
const SCRIPT = `window.cspHead = (window.cspHead || 0) + 1;`;

// An object, so that the shell of a page that the browser renders has it.
export const head: Levels["csp/layout"]["head"] = {
	elements: [
		{ tagName: "script", key: "csp", textContent: SCRIPT },
		{
			tagName: "style",
			key: "csp-style",
			textContent: "#csp-inline { text-transform: uppercase }",
		},
	],
};

export default function CspLayout(props: { children: ReactNode }) {
	return (
		<>
			<nav>
				<Link id="to-csp" href="/csp">
					With a part that waits
				</Link>
				<Link id="to-csp-next" href="/csp/next">
					With a head of its own
				</Link>
				<Link id="to-csp-client" href="/csp/client">
					Rendered by the browser
				</Link>
			</nav>
			<p id="csp-inline">styled in the head</p>
			<p id="csp-file">styled by a file</p>
			{props.children}
		</>
	);
}
