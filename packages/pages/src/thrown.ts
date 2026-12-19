// What was thrown on the server, shown in the browser, in development
// alone: a page whose level failed shows its boundary, as it will when the
// app is built, and what the terminal says is over it.

/** What was thrown on the server, as the browser is told in development. */
export interface Thrown {
	message: string;
	/** As the runtime wrote it, and after it that of each cause. */
	stack: string;
}

// As far as the causes of an error are followed.
const DEEPEST = 5;

/**
 * What the browser is told of something that was thrown on the server:
 * nothing, unless this is Vite's development server. The plugin for the
 * routes says that it is (`import.meta.env.BARTOK_PAGES_DEV`), so an app
 * that was built tells nobody, and neither does a program without the
 * plugin.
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
 * Shows what was thrown on the server, in the browser: in the overlay of
 * Vite's client, which is an element that the client defines. It is over
 * the page and no part of it, goes when it is clicked away, and Vite loads
 * the document again when a module is edited while it is there.
 */
export function showThrown(thrown: Thrown): void {
	if (typeof customElements === "undefined") return;

	void customElements.whenDefined(OVERLAY).then(() => {
		const Overlay = customElements.get(OVERLAY) as
			(new (error: Thrown) => HTMLElement) | undefined;
		if (!Overlay) return;
		// One at a time, as Vite has it: the last is what is to be read.
		for (const shown of document.querySelectorAll(OVERLAY)) {
			(shown as HTMLElement & { close?: () => void }).close?.();
		}

		document.body.append(new Overlay(thrown));
	});
}
