// What was thrown on the server, shown in the browser, in development
// alone: a page whose level failed shows its boundary, as it will when the
// app is built, and what the terminal says is over it.

/** A value thrown on the server, as the browser receives it in development. */
export interface Thrown {
	message: string;
	/**
	 * The stack trace as the runtime formatted it, followed by the stack
	 * trace of each cause.
	 */
	stack: string;
}

// As far as the causes of an error are followed.
const DEEPEST = 5;

/**
 * Returns what the browser receives about a value thrown on the server.
 * Returns `undefined` outside Vite's development server. The routes plugin
 * sets `import.meta.env.BARTOK_PAGES_DEV` in the development server, so a
 * built app sends nothing, and neither does a program without the plugin.
 */
export function thrownOf(error: unknown): Thrown | undefined {
	if (!import.meta.env?.BARTOK_PAGES_DEV) return undefined;

	if (!(error instanceof Error)) {
		let text: string;
		try {
			text =
				typeof error === "object" && error !== null
					? JSON.stringify(error)
					: String(error);
		} catch {
			text = Object.prototype.toString.call(error);
		}

		return { message: `Thrown, and no error: ${text}`, stack: "" };
	}

	let stack = error.stack ?? "";
	let { cause } = error;
	for (let depth = 0; cause !== undefined && depth < DEEPEST; depth++) {
		const caused = cause instanceof Error;
		stack +=
			"\nCaused by: " +
			(caused ? (cause as Error).stack || String(cause) : String(cause));
		cause = caused ? (cause as Error).cause : undefined;
	}

	return { message: error.message || error.name, stack };
}

const OVERLAY = "vite-error-overlay";

/**
 * Shows a value thrown on the server in Vite's error overlay, a custom
 * element that Vite's client defines. The overlay covers the page and is
 * not part of it. A click dismisses it. While the overlay is open, Vite
 * reloads the document when a module is edited.
 */
export function showThrown(thrown: Thrown): void {
	if (typeof customElements === "undefined") return;

	void customElements.whenDefined(OVERLAY).then(() => {
		const Overlay = customElements.get(OVERLAY) as
			| (new (error: Thrown) => HTMLElement)
			| undefined;
		if (!Overlay) return;
		// One at a time, as Vite has it: the last is what is to be read.
		for (const shown of document.querySelectorAll(OVERLAY)) {
			(shown as HTMLElement & { close?: () => void }).close?.();
		}

		document.body.append(new Overlay(thrown));
	});
}
