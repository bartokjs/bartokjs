// Solid on the server.
import { createComponent, renderToStream } from "@solidjs/web";
import type { RenderOptions, ServerRenderer } from "@bartokjs/pages/renderer";
import { still } from "./context.ts";
import { Boundary, Root, type Component } from "./tree.ts";

export type { RenderOptions };

export const renderer: ServerRenderer<Component> = {
	Boundary,
	// A stream, given when everything outside a `<Loading>` has been
	// rendered: that is what fails the page if it throws. What is inside one
	// is sent when it is there.
	//
	// The page's scripts are written after that first part, so that it is
	// taken over in the browser while the rest is on its way.
	async render(parts, reach, options, scripts) {
		const whole = options.stream === false;
		const modules = whole ? [] : scripts.take();
		// Of the document's content security policy, for every script that
		// is written here: Solid's own, and those of the modules.
		const { nonce } = scripts;
		const nonced = nonce === undefined ? "" : ` nonce="${attribute(nonce)}"`;

		let failed: { error: unknown } | undefined;
		let given = false;
		let done!: () => void;
		const first = new Promise<void>((resolve) => (done = resolve));

		const rendered = renderToStream(
			() =>
				createComponent(Root, {
					parts: () => parts,
					reached: still(reach),
					nonce,
				}),
			{
				...(nonce !== undefined && { nonce }),
				onCompleteShell({ write }) {
					for (const module of modules) {
						// `async`: a module is otherwise run when the whole
						// document has come.
						write(
							`<script type="module" async src="${attribute(module)}"${nonced}></script>`,
						);
					}
					done();
				},
				// Everything that goes wrong in the render is said here.
				//
				// What fails the page is kept for who is told of the failure,
				// who says it: the pages render again then, with a boundary in
				// the place of what failed. So does what a part inside a
				// `<Loading>` was refused, with no `<Errored>` of the app's
				// around it, while nothing has been given yet: Solid would send
				// the page without the part, and the browser, which is told of
				// the refusal and does not ask again, would put the boundary in
				// the page's place itself.
				//
				// After the stream was given that is what happens, and the
				// server hears of it here, as of what an `<Errored>` caught.
				onError(error, context) {
					const handling = context?.handling;
					if (handling === "failed" || (handling === "client" && !given)) {
						failed ??= { error };
						done();
					} else if (!(
						error instanceof DOMException && error.name === "AbortError"
					)) {
						console.error(error);
					}
				},
			},
		);

		if (whole) {
			// All of it, when nothing in it waits any more.
			const html = await rendered;
			if (failed) throw failed.error;
			return html;
		}

		const stream = rendered.readable;
		await first;
		if (failed) {
			void stream.cancel();
			throw failed.error;
		}

		given = true;
		return stream;
	},
};

const attribute = (value: string) =>
	value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
