// What the HTML of a Markdown file has for the browser to act on, and what
// a click on it does. The HTML is a string that no component renders, so
// one listener on the element around it handles every click: an element
// that does something has `data-action`, and its state is in the DOM.

const COPY = "Copy";

/**
 * The button that copies a block of code. The server writes it after the
 * block's `<pre>`, in an element with the class `code` around both. It
 * says what it did where its label is, to a screen reader too.
 */
export const COPY_BUTTON = `<button type="button" class="copy" data-action="copy"><span aria-live="polite">${COPY}</span></button>`;

/**
 * Handles a click in an element whose HTML is a Markdown file's: the
 * `onClick` of a `<Markup>`.
 */
export function act(event: MouseEvent): void {
	const { target, currentTarget } = event;
	if (!(target instanceof Element) || !(currentTarget instanceof Element)) {
		return;
	}

	const element = target.closest("[data-action]");
	if (!element || !currentTarget.contains(element)) return;

	if (element.getAttribute("data-action") === "copy") copyCode(element);
}

// The timer that puts a button's label back.
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

function copyCode(button: Element): void {
	const code = button.closest(".code")?.querySelector("pre")?.textContent;
	const label = button.querySelector("span");
	if (code === undefined || code === null || !label) return;

	void navigator.clipboard
		.writeText(code)
		.then(
			() => "Copied",
			() => "Couldn't copy",
		)
		.then((said) => {
			label.textContent = said;
			clearTimeout(timers.get(button));
			timers.set(
				button,
				setTimeout(() => {
					label.textContent = COPY;
				}, 2000),
			);
		});
}
