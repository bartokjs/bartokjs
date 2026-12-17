// The client in a document: it reads what the server left in the page,
// has the renderer take the page over, and tells it whenever the client
// shows another page. Everything else is in `client.ts`, and what knows a
// UI library is the renderer.
import { parse } from "devalue";
import {
	createClient,
	type Client,
	type ClientRoute,
	type Find,
	type Shown,
} from "./client.ts";
import type { PagePayload } from "./payload.ts";
import { plan, type Level } from "./plan.ts";
import type { BrowserRenderer } from "./renderer.ts";

export interface StartOptions {
	/** The pages, from the written routes of the browser. */
	routes: readonly ClientRoute[];
	/** The finder, from the same file. */
	find: Find;
	/** What renders the pages, from the same file. */
	renderer: BrowserRenderer;
}

/**
 * Makes the page that the server rendered a page of the browser: imports
 * the modules of the page that the payload names, and has the renderer
 * take over what is in the root element.
 *
 * Which page it is comes from the payload and not from the path: the
 * server may have rendered another one than the path's first.
 */
export async function start(options: StartOptions): Promise<Client> {
	const { renderer, ...rest } = options;
	const client = createClient({
		...rest,
		origin: location.origin,
		reload: (url) => location.assign(url),
	});

	const block = document.getElementById("rakkas-data")!;
	const payload = parse(block.textContent) as PagePayload;
	await client.adopt(payload, location.href);

	const partsOf = (shown: Shown) =>
		plan(
			shown.layouts as readonly Level[],
			shown.page as Level,
			shown.payload,
			renderer.Boundary,
		);

	// Made once for each page that is shown, and not for each one who asks.
	let parts = partsOf(client.current()!);
	renderer.mount(document.getElementById("root")!, {
		current: () => parts,
		subscribe: (listener) =>
			client.subscribe((shown) => {
				parts = partsOf(shown);
				listener();
			}),
	});

	return client;
}
