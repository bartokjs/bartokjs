// The binding of the client to Preact and to the document: it reads what
// the server left in the page, hydrates it, and renders again whenever the
// client shows another page. Everything else is in `client.ts`.
import { parse } from "devalue";
import { h, hydrate } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
	createClient,
	type Client,
	type ClientRoute,
	type Find,
} from "./client.ts";
import type { PagePayload } from "./payload.ts";
import { tree, type Rendered } from "./tree.ts";

export interface StartOptions {
	/** The pages, from the written routes of the browser. */
	routes: readonly ClientRoute[];
	/** The finder, from the same file. */
	find: Find;
}

/**
 * Makes the page that the server rendered a page of the browser: imports
 * the modules of the page that the payload names, and hydrates.
 *
 * Which page it is comes from the payload and not from the path: the
 * server may have rendered another one than the path's first.
 */
export async function start(options: StartOptions): Promise<Client> {
	const client = createClient({
		...options,
		origin: location.origin,
		reload: (url) => location.assign(url),
	});

	const block = document.getElementById("rakkas-data")!;
	const payload = parse(block.textContent) as PagePayload;
	await client.adopt(payload, location.href);

	hydrate(h(Root, { client }), document.getElementById("root")!);
	return client;
}

// Hydrated once. A navigation changes what the client shows, and this
// renders it: nothing is mounted a second time.
function Root({ client }: { client: Client }) {
	const [shown, setShown] = useState(client.current()!);

	useEffect(() => {
		// What was shown between the render and this.
		setShown(client.current()!);
		return client.subscribe(setShown);
	}, [client]);

	return tree(
		shown.layouts as readonly Rendered[],
		shown.page as Rendered,
		shown.payload,
	);
}
