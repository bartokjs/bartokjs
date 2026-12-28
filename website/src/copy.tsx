import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

/**
 * A button that copies a text: the text itself, or what a function loads
 * when the button is pressed. It says for two seconds whether it did.
 */
export function CopyButton(props: {
	text: string | (() => Promise<string>);
	class?: string;
	children: ComponentChildren;
}) {
	const [done, setDone] = useState<"copied" | "failed">();

	function press() {
		copy(props.text)
			.then(
				() => setDone("copied"),
				() => setDone("failed"),
			)
			.finally(() => setTimeout(() => setDone(undefined), 2000));
	}

	return (
		<button type="button" class={props.class} onClick={press}>
			{/* What was done is said to a screen reader too. */}
			<span aria-live="polite">
				{done === "copied"
					? "Copied"
					: done === "failed"
						? "Couldn't copy"
						: props.children}
			</span>
		</button>
	);
}

async function copy(text: string | (() => Promise<string>)): Promise<void> {
	if (typeof text === "string") {
		await navigator.clipboard.writeText(text);
		return;
	}

	// Safari lets a page write to the clipboard only while it handles the
	// click, so the clipboard is given a promise of the text at once, and
	// the text when it has loaded.
	if (typeof ClipboardItem === "function") {
		const loaded = text().then(
			(value) => new Blob([value], { type: "text/plain" }),
		);
		await navigator.clipboard.write([
			new ClipboardItem({ "text/plain": loaded }),
		]);
		return;
	}

	await navigator.clipboard.writeText(await text());
}
