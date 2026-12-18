// The browser's side of pages: which page a URL is, its modules and its
// data. It knows of no renderer and reads nothing of the DOM: what it needs
// of the browser is given to it, so it runs in a test as it is.
import { parse } from "devalue";
import { ACTION } from "./form.ts";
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
	readonly head?: unknown;
	readonly boundaryHead?: unknown;
	readonly common?: object;
}

/** A page, as the written routes of the browser have it. */
export interface ClientRoute {
	/**
	 * What imports the modules of the page's layouts, the outermost first.
	 * Each gives a `LevelModule`. The type does not say so: a module may
	 * have nothing of what is read here (a layout that is hooks and a
	 * before-load alone has nothing for the browser at all), and would not
	 * be taken for one.
	 */
	readonly layouts: readonly (() => Promise<object>)[];
	/** What imports the page's module. */
	readonly page: () => Promise<object>;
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
	/** The time in milliseconds. `Date.now`, unless another is given. */
	now?: () => number;
	/**
	 * For development: the module that took the place of one that was
	 * imported, or the module itself. An import gives the one that was
	 * imported first however often it is asked.
	 */
	latest?: (module: LevelModule) => LevelModule;
}

/** A URL that the client cannot make a page of: it is to be loaded in full. */
export interface Leave {
	leave: string;
}

/** What became of a form that was sent: see `Client.submit`. */
export type Sent =
	/** The page as it is after the form, which says what became of it. */
	| { shown: Shown }
	/** Where the server form redirected to. */
	| { redirect: string }
	/**
	 * Nothing that the client understands came back: the status of what
	 * did, or 0 when nothing did.
	 */
	| { failed: number };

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
	/**
	 * As `load`, but what cannot be done here is said and not done: the
	 * answer is the page, or the URL to load in full, or `undefined` when
	 * the signal was aborted. What `prefetch` kept for the URL is used, once.
	 */
	prepare(
		url: string | URL,
		signal?: AbortSignal,
	): Promise<Shown | Leave | undefined>;
	/** Whether a page of the app has the URL, as far as the browser knows. */
	has(url: string | URL): boolean;
	/**
	 * Imports the modules of a URL's page before it is asked for. With
	 * `data` its data is asked for as well, and kept for the next `prepare`
	 * of that URL, for a short time. One URL's data is kept: asking for
	 * another's lets go of it. Nothing is loaded in full by this.
	 */
	prefetch(url: string | URL, data?: boolean): void;
	/**
	 * Sends a form to a server form, at the page that is shown: a POST to
	 * where the page's data is. The answer is the page's data as it is
	 * after the form, with what became of the form, and the page is shown
	 * with it, unless another page is shown by then. A redirect is said and
	 * not followed.
	 *
	 * Nothing is loaded in full by this, and nothing is sent again: a form
	 * that was sent twice may have been taken twice.
	 */
	submit(id: string, body: FormData): Promise<Sent>;
}

// A server that redirects in a circle is the browser's to complain about.
const MAX_REDIRECTS = 10;

// How long data that was asked for early is good for: the time between
// pointing at a link and clicking it, generously.
const KEPT_FOR = 10_000;

export function createClient(options: ClientOptions): Client {
	const { routes, find, origin, reload } = options;
	const ask = options.fetch ?? ((url, init) => fetch(url, init));
	const buildId = options.buildId ?? BUILD_ID;
	const now = options.now ?? Date.now;

	let shown: Shown | undefined;
	// What was asked for early, with its data.
	let kept:
		| {
				href: string;
				until: number;
				result: Promise<Shown | Leave | undefined>;
		  }
		| undefined;
	const listeners = new Set<(shown: Shown) => void>();

	const { latest } = options;
	const modulesOf = (route: ClientRoute) =>
		Promise.all([
			Promise.all(route.layouts.map((layout) => layout())),
			route.page(),
		]).then(
			latest
				? ([layouts, page]): [LevelModule[], LevelModule] => [
						layouts.map(latest),
						latest(page),
					]
				: undefined,
		);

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
			return isPayload(value) && value.pages === buildId ? value : undefined;
		} catch {
			return undefined;
		}
	}

	const resolve = (to: string | URL) => new URL(to, shown?.url ?? origin);

	const routeOf = (url: URL) => {
		if (url.origin !== origin) return undefined;
		const found = find("GET", url.pathname);
		return found.found ? routes[found.data] : undefined;
	};

	async function prepare(
		to: string | URL,
		signal?: AbortSignal,
	): Promise<Shown | Leave | undefined> {
		const url = resolve(to);

		if (kept?.href === url.href) {
			const early = kept;
			kept = undefined;
			if (early.until > now()) {
				const result = await early.result;
				if (signal?.aborted) return undefined;
				// Anything but a page is asked for again: the answer may be
				// another by now, and it is this request that decides.
				if (result && !("leave" in result)) return result;
			}
		}

		return fresh(url, signal);
	}

	async function fresh(
		from: URL,
		signal: AbortSignal | undefined,
	): Promise<Shown | Leave | undefined> {
		let url = from;
		const leave = (): Leave => ({ leave: url.href });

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
		prepare,
		has: (url) => routeOf(resolve(url)) !== undefined,

		async load(to, signal) {
			const result = await prepare(to, signal);
			if (result && "leave" in result) {
				reload(result.leave);
				return undefined;
			}

			return result;
		},

		prefetch(to, data = false) {
			const url = resolve(to);
			const route = routeOf(url);
			if (!route) return;

			if (!data || !route.data) {
				modulesOf(route).catch(() => {});
				return;
			}

			// Already on its way, or just here.
			if (kept?.href === url.href && kept.until > now()) return;
			kept = {
				href: url.href,
				until: now() + KEPT_FOR,
				result: fresh(url, undefined),
			};
		},

		subscribe(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		async submit(id, body) {
			const from = shown;
			if (!from) return { failed: 0 };

			const url = new URL(from.url);
			url.searchParams.delete(ACTION);
			url.searchParams.set(ACTION, id);

			let status = 0;
			let got: Payload | undefined;
			try {
				const response = await ask(dataPath(url.pathname) + url.search, {
					method: "POST",
					body,
					headers: { accept: "application/json" },
				});
				status = response.status;
				const value: unknown = parse(await response.text());
				if (isPayload(value) && value.pages === buildId) got = value;
			} catch {
				// Nothing came, or nothing that can be read.
			}

			if (!got) return { failed: status };
			if ("redirect" in got) {
				return { redirect: new URL(got.redirect, from.url).href };
			}

			let { layouts, page } = from;
			if (got.route !== from.payload.route) {
				// A level declined or rewrote, and another page answered.
				const other =
					typeof got.route === "number" ? routes[got.route] : undefined;
				if (!other) return { failed: status };
				try {
					[layouts, page] = await modulesOf(other);
				} catch {
					return { failed: status };
				}
			}

			const next: Shown = { url: from.url, layouts, page, payload: got };
			if (shown === from) show(next);
			return { shown: next };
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
