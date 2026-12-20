import type { ReactNode } from "react";
import { Link } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";
import "./theme.css";

// A dark mode without a flash of the other one: a script in the head,
// which a browser runs where it reads it, before anything of the body is
// there to be painted. The visitor's choice is kept in the browser, and
// without one the system's is taken. It counts its runs and says when it
// ran, for the tests.
const SCRIPT = `(function () {
	var chosen = null;
	try {
		chosen = localStorage.getItem("theme");
	} catch (error) {}
	var dark = chosen
		? chosen === "dark"
		: matchMedia("(prefers-color-scheme: dark)").matches;
	document.documentElement.classList.toggle("dark", dark);
	window.themeRuns = (window.themeRuns || 0) + 1;
	window.themeAt = performance.now();
})();`;

// An object, so that it is known without the page's data.
export const head: Levels["theme/layout"]["head"] = {
	htmlClassNames: { themed: true },
	elements: [{ tagName: "script", key: "theme", textContent: SCRIPT }],
};

export default function ThemeLayout(props: { children: ReactNode }) {
	return (
		<>
			<button
				id="toggle"
				onClick={() => {
					// The class is the script's and this button's: the head has
					// names of its own, and leaves this one alone.
					const dark = document.documentElement.classList.toggle("dark");
					localStorage.setItem("theme", dark ? "dark" : "light");
				}}
			>
				Dark or light
			</button>
			<nav>
				<Link id="to-theme" href="/theme">
					Rendered by the server
				</Link>
				<Link id="to-theme-other" href="/theme/other">
					Another one
				</Link>
				<Link id="to-theme-client" href="/theme/client">
					Rendered by the browser
				</Link>
				<Link id="to-theme-loaded" href="/theme/loaded">
					Rendered by the browser, with its data
				</Link>
				<Link id="to-title" href="/title">
					Outside
				</Link>
			</nav>
			{props.children}
		</>
	);
}
