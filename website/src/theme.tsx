// The choice of a light or a dark theme. Without a choice the site has the
// system's, by its style sheet alone. A reader who chose the other one has
// it as the class `light` or `dark` of the root, and in `localStorage`.

const KEY = "theme";

/**
 * The script of the document's head, which sets the class before the first
 * paint. See "Running a script before the first paint" in the docs of
 * Bartok Pages.
 */
export const THEME_SCRIPT = `try {
	var theme = localStorage.getItem("${KEY}");
	if (theme === "light" || theme === "dark") {
		document.documentElement.classList.add(theme);
	}
} catch (error) {}`;

function switchTheme() {
	const root = document.documentElement;
	const system = matchMedia("(prefers-color-scheme: dark)").matches
		? "dark"
		: "light";
	const shown = root.classList.contains("dark")
		? "dark"
		: root.classList.contains("light")
			? "light"
			: system;
	const next = shown === "dark" ? "light" : "dark";

	root.classList.remove("light", "dark");
	// A choice that is the system's own is no choice: the site follows the
	// system again.
	if (next !== system) root.classList.add(next);
	try {
		if (next === system) localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, next);
	} catch {
		// A browser that keeps nothing: the choice is this document's alone.
	}
}

/**
 * The button of the header. It has both pictures, a sun and a moon, and the
 * style sheet shows the one of the theme that is on: the server does not
 * know which that is.
 */
export function ThemeSwitch() {
	return (
		<button
			class="theme-switch"
			type="button"
			aria-label="Switch between the light and the dark theme"
			title="Switch between the light and the dark theme"
			onClick={switchTheme}
		>
			<svg viewBox="0 0 24 24" aria-hidden="true">
				<g class="sun">
					<circle cx="12" cy="12" r="4.5" />
					<path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77" />
				</g>
				<path class="moon" d="M12 3A9 9 0 1 0 21 12A7 7 0 0 1 12 3Z" />
			</svg>
		</button>
	);
}
