// The browser's side of pages: which page a URL is, its modules and its
// data. It knows of no renderer and reads nothing of the DOM: what it needs
// of the browser is given to it, so it runs in a test as it is.
import { parse } from "devalue";
import {
	BUILD_ID,
	dataPath,
	isPayload,
	payloadWithoutData,
	type PagePayload,
	type Payload,
} from "./payload.ts";

/** What is read here of a layout's or a page's module. */
export interface LevelModule {
	readonly default?: unknown;
	readonly Boundary?: unknown;
	readonly common?: object;
}

/** A page, as the written routes of the browser have it. */
export interface ClientRoute {
	/** What imports the modules of the page's layouts, the outermost first. */
	readonly layouts: readonly (() => Promise<LevelModule>)[];
	/** What imports the page's module. */
	readonly page: () => Promise<LevelModule>;
	/**
	 * Whether the server has to be asked before the page is shown: a level
	 * has hooks, a before-load or a load.
	 */
	readonly data: boolean;
}

/** Finds the page of a path: its place among the routes, and its parameters. */
export type Find = (
	method: string,
	path: string,
) =>
	| { found: true; data: number; params: Readonly<Record<string, string>> }
	| { found: false };

const NOT_FOUND = Object.freeze({
	found: false,
	status: 404,
	allow: undefined,
});
const BAD_PARAMETER = Object.freeze({
	found: false,
	status: 400,
	allow: undefined,
});

/**
 * Makes the finder of the written routes, from the code that Bartok's route
 * compiler generated for the patterns of the pages. It is what the server
 * matches with, so the browser finds the page that the server would.
 *
 * The code is written into the file when the app is built, so nothing is
 * made from a string here.
 */
export function matcher(
	make: (
		notFound: object,
		badParameter: object,
		decode: (value: string) => string | undefined,
		allow: (known: string[] | undefined, methods: string[]) => string[],
		constants: readonly unknown[],
	) => unknown,
	constants: readonly unknown[],
): Find {
	return make(NOT_FOUND, BAD_PARAMETER, decode, allow, constants) as Find;
}

function decode(value: string): string | undefined {
	try {
		return decodeURIComponent(value);
	} catch {
		return undefined;
	}
}

// For a path that other methods have. The browser asks with one method, so
// this is only here because the generated code names it.
function allow(known: string[] | undefined, methods: string[]): string[] {
	return known === undefined ? methods : [...new Set([...known, ...methods])];
}

/** A page that can be shown: its modules and what they are rendered with. */
export interface Shown {
	/**
	 * The URL of the page. After a redirect it is where the redirect led,
	 * and not what was asked for.
	 */
	url: string;
	layouts: readonly LevelModule[];
	page: LevelModule;
	payload: PagePayload;
}

export interface ClientOptions {
	routes: readonly ClientRoute[];
	find: Find;
	/** The origin of the app: a URL of another one is not a page of it. */
	origin: string;
	/**
	 * Loads a URL in full, as a link without a script does. It is what is
	 * done whenever the page cannot be put together here.
	 */
	reload: (url: string) => void;
	/** `fetch`, unless another is given. */
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
	/** The build of the client. Its own, unless another is given. */
	buildId?: string;
}

export interface Client {
	/** What is shown. */
	current(): Shown | undefined;
	/** Shows a page, and tells the listeners. */
	show(shown: Shown): void;
	/** Calls a function whenever another page is shown. Returns what ends it. */
	subscribe(listener: (shown: Shown) => void): () => void;
	/**
	 * Takes the page that the server rendered, from the payload in the
	 * document: imports its modules and shows it.
	 */
	adopt(payload: PagePayload, url: string): Promise<Shown>;
	/**
	 * Puts the page of a URL together: its modules, and its data when the
	 * page needs the server. It does not show it.
	 *
	 * Gives `undefined` when there is nothing to show: the signal was
	 * aborted, or the URL is being loaded in full (`reload` was called),
	 * which is what happens for whatever this cannot do itself.
	 */
	load(url: string | URL, signal?: AbortSignal): Promise<Shown | undefined>;
}

// A server that redirects in a circle is the browser's to complain about.
const MAX_REDIRECTS = 10;

export function createClient(options: ClientOptions): Client {
	const { routes, find, origin, reload } = options;
	const ask = options.fetch ?? ((url, init) => fetch(url, init));
	const buildId = options.buildId ?? BUILD_ID;

	let shown: Shown | undefined;
	const listeners = new Set<(shown: Shown) => void>();

	const modulesOf = (route: ClientRoute) =>
		Promise.all([
			Promise.all(route.layouts.map((layout) => layout())),
			route.page(),
		]);

	// The answer of the data route, or `undefined` for anything else that
	// came in its place: a page of HTML, the answer of a hook or of a host,
	// the data of another build, nothing at all.
	async function request(
		url: URL,
		signal: AbortSignal | undefined,
	): Promise<Payload | undefined> {
		try {
			const response = await ask(dataPath(url.pathname) + url.search, {
				headers: { accept: "application/json" },
				signal,
			});
			// The status is not read: a host of files says 200 for everything
			// that it has, and a failure has its status in the body.
			const value: unknown = parse(await response.text());
			return isPayload(value) && value.rakkas === buildId ? value : undefined;
		} catch {
			return undefined;
		}
	}

	async function load(
		to: string | URL,
		signal?: AbortSignal,
	): Promise<Shown | undefined> {
		let url = new URL(to, shown?.url ?? origin);

		const leave = () => {
			reload(url.href);
			return undefined;
		};

		for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
			if (url.origin !== origin) return leave();

			const found = find("GET", url.pathname);
			const route = found.found ? routes[found.data] : undefined;
			// No page has the path: the server may have something else there.
			if (!found.found || !route) return leave();

			// At once, while the data is on its way. If the server answers
			// with another page, these were for nothing.
			let modules = modulesOf(route);
			modules.catch(() => {});

			let payload: PagePayload | undefined;
			if (route.data) {
				const got = await request(url, signal);
				if (signal?.aborted) return undefined;
				if (!got) return leave();

				if ("redirect" in got) {
					url = new URL(got.redirect, url);
					continue;
				}

				payload = got;
				if (payload.route !== found.data) {
					// A level declined or rewrote, and another page answered.
					const other =
						typeof payload.route === "number"
							? routes[payload.route]
							: undefined;
					if (!other) return leave();
					modules = modulesOf(other);
				}
			}

			let layouts: LevelModule[];
			let page: LevelModule;
			try {
				[layouts, page] = await modules;
			} catch {
				// A file that is gone, as after a deploy: the server has the
				// new ones.
				return leave();
			}

			if (signal?.aborted) return undefined;

			payload ??= payloadWithoutData(found.data, found.params, [
				...layouts,
				page,
			]);

			return { url: url.href, layouts, page, payload };
		}

		return leave();
	}

	function show(next: Shown): void {
		shown = next;
		for (const listener of listeners) listener(next);
	}

	return {
		current: () => shown,
		show,
		load,

		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		async adopt(payload, url) {
			const route =
				typeof payload.route === "number" ? routes[payload.route] : undefined;
			if (!route) {
				throw new Error(
					`The page was rendered for a route that the client does not have: ${String(payload.route)}`,
				);
			}

			const [layouts, page] = await modulesOf(route);
			const adopted: Shown = { url, layouts, page, payload };
			show(adopted);
			return adopted;
		},
	};
}
