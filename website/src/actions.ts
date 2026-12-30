// What the HTML of a Markdown file has for the browser to act on, and what
// the browser does with it. The HTML is a string that no component renders,
// so one listener on the element around it handles every click, and one
// the pointer: an element that does something has `data-action`, a name
// with a type to show has the class `typed`, and their state is in the DOM.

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

	// A tap, where there is no pointer to hold over a name.
	const name = target.closest(".typed");
	if (name && currentTarget.contains(name)) show(name);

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

// How long the pointer is on a name before its type shows, in
// milliseconds: a pointer that crosses a block of code shows none.
const WAIT = 150;

// The one element that shows a name's type, the name that it shows the type
// of, and the timer of the name that the pointer is on.
let popover: HTMLElement | undefined;
let shown: Element | undefined;
let waiting: ReturnType<typeof setTimeout> | undefined;

/**
 * Shows the type of the name that the pointer is on, as an editor does:
 * the `onMouseOver` of a `<Markup>` whose HTML is a Markdown file's. The
 * server wrote the type (`data-type`) and what the name's documentation
 * begins with (`data-doc`) into the HTML, on an element with the class
 * `typed` around the name.
 */
export function point(event: MouseEvent): void {
	const name =
		event.target instanceof Element ? event.target.closest(".typed") : null;
	clearTimeout(waiting);
	if (!name) {
		hide();
	} else if (name !== shown) {
		waiting = setTimeout(() => show(name), WAIT);
	}
}

/** Hides the type that is shown: the `onMouseLeave` of the `<Markup>`. */
export function hide(): void {
	clearTimeout(waiting);
	if (!shown || !popover) return;

	shown = undefined;
	popover.hidden = true;
	removeEventListener("scroll", hide, true);
	removeEventListener("keydown", hide);
	removeEventListener("popstate", hide);
	removeEventListener("click", clickedElsewhere, true);
}

function clickedElsewhere(event: MouseEvent): void {
	if (!(event.target instanceof Node) || !shown?.contains(event.target)) {
		hide();
	}
}

function show(name: Element): void {
	if (name === shown || !name.isConnected) return;

	const type = name.getAttribute("data-type");
	const doc = name.getAttribute("data-doc");
	if (!popover) {
		popover = document.createElement("div");
		popover.className = "type-popover";
		popover.setAttribute("role", "tooltip");
		// Outside the HTML that the page replaces.
		document.body.append(popover);
	}

	popover.replaceChildren();
	if (type !== null) {
		const code = document.createElement("pre");
		code.textContent = type;
		popover.append(code);
	}

	if (doc !== null) {
		const text = document.createElement("p");
		// The documentation's code is between backticks.
		doc.split("`").forEach((part, index) => {
			if (index % 2 === 0) {
				text.append(part);
			} else {
				const code = document.createElement("code");
				code.textContent = part;
				text.append(code);
			}
		});
		popover.append(text);
	}

	popover.hidden = false;

	// Under the name, or over it where the window ends first, and inside
	// the window's width.
	const edge = 8;
	const at = name.getBoundingClientRect();
	const { width, height } = popover.getBoundingClientRect();
	const under = at.bottom + 6;
	const over = at.top - 6 - height;
	popover.style.left = `${Math.max(edge, Math.min(at.left, innerWidth - width - edge))}px`;
	popover.style.top = `${under + height > innerHeight - edge && over >= edge ? over : under}px`;

	if (!shown) {
		// Whatever moves the name or takes it away hides its type.
		addEventListener("scroll", hide, { capture: true, passive: true });
		addEventListener("keydown", hide);
		addEventListener("popstate", hide);
		addEventListener("click", clickedElsewhere, true);
	}

	shown = name;
}
