// The browser's side of pages: which page a URL is, its modules and its
// data. It knows of no renderer and reads nothing of the DOM: what it needs
// of the browser is given to it, so it runs in a test as it is.
import { parse } from "devalue";
import { ACTION } from "./form.ts";
import { LoadedOutcome, RedirectOutcome, RefusedOutcome } from "./outcome.ts";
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
	readonly clientLoad?: unknown;
	readonly clientBeforeLoad?: unknown;
}

/**
 * What a level's `clientLoad` is given: the load of the browser, which
 * runs there whenever the page is put together, and for the page that the
 * server rendered once the browser has taken it over.
 *
 * What it returns is the level's data in the place of the server's, so a
 * level without one is a level whose `clientLoad` returns `serverData()`.
 * It can return `redirect()` and `refused()` as a `serverLoad` can.
 */
export interface ClientLoadContext<
	Params = Readonly<Record<string, string>>,
	ServerData = object,
	Locals = object,
> {
	/** The parameters of the page's path. */
	params: Params;
	/** The URL of the page. */
	url: URL;
	/** Aborted when the page is not going to be shown after all. */
	signal: AbortSignal;
	/**
	 * What the before-loads of the browser gave (`clientBeforeLoad`): the
	 * level's own, and those of the layouts outside it.
	 */
	locals: Locals;
	/**
	 * What the level's `serverLoad` gave, where that is here already and
	 * nothing has to be asked for: for the page that the server rendered,
	 * for a shell that came with the page's data, and after a form, whose
	 * answer has the page's data. Nothing (`undefined`) for a navigation
	 * and when the page's data is asked for again.
	 *
	 * So a load that would make what the server made returns this where
	 * there is any: `served ?? fetchIt()`. It is an object with nothing in
	 * it for a level whose `serverLoad` returned nothing, or that has none.
	 */
	served: ServerData | undefined;
	/**
	 * What the level's `serverLoad` gave: nothing in it for a level without
	 * one. The server is asked once for all of a page's levels, and a load
	 * that does not wait for this runs beside that request. For the page
	 * that the server rendered it is what the document came with.
	 *
	 * Where every level of the page that has something of the server has a
	 * `clientLoad`, the server is asked when the first of them calls this,
	 * and not at all when none does: its hooks and before-loads do not run
	 * for the page then.
	 *
	 * It does not settle with data when the server answers with something
	 * else (a redirect, a level that refused): what the load made is not
	 * used then, and the signal is aborted.
	 */
	serverData(): Promise<ServerData>;
}

/**
 * What a layout's `clientBeforeLoad` is given: the before-load of the
 * browser, which runs there whenever a page under the layout is put
 * together, before the server is asked and before any load, after those of
 * the layouts outside. For the page that the server rendered it runs once
 * the browser has taken the page over.
 *
 * What it returns is in the `locals` of the layouts further in and of
 * every load of the browser from its own level inward. It can return
 * `redirect()`, for which the server is not asked, and `refused()`, which
 * is a failure of its level.
 */
export interface ClientBeforeLoadContext<
	Params = Readonly<Record<string, string>>,
	Locals = object,
> {
	/** The parameters of the page's path. */
	params: Params;
	/** The URL of the page. */
	url: URL;
	/** Aborted when the page is not going to be shown after all. */
	signal: AbortSignal;
	/** What the before-loads of the layouts outside gave. */
	locals: Locals;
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
	 * has hooks, a before-load or a load. `"asked"` where every such level
	 * has a load of the browser too (`clientLoad`): then the server is
	 * asked when one of those asks for its data (`serverData()`), and not
	 * at all when none does. `"waits"` where a layout has a before-load of
	 * the browser (`clientBeforeLoad`): the server is asked when those have
	 * let the page be.
	 */
	readonly data: boolean | "asked" | "waits";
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
	/** Told what a `clientLoad` threw. `console.error`, unless given. */
	report?: (error: unknown) => void;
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
	/**
	 * Where the server answered the request for the page's data with
	 * something that is no data: the status of that, or 0 when nothing came.
	 */
	status?: number;
	/** The server redirected more often than anything is followed. */
	circle?: boolean;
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

/**
 * What became of asking for a page's data again: the page has it, or the
 * page is as it was, with what came in the place of data. (What is shown
 * in the page's place, where it is not to stay, is said with `undefined`.)
 */
export type Refetched =
	| { ok: true }
	| {
			ok: false;
			/**
			 * The status of what came: of a level that refused or failed, of
			 * a redirect, or of an answer that is no data. 0 when nothing came.
			 */
			status: number;
			/** What a level refused with. */
			data?: unknown;
			/**
			 * Where the server redirected to. It is not gone to here: that is
			 * the caller's to do, where the page is not to stay.
			 */
			redirect?: string;
	  };

export interface Client {
	/** What is shown. */
	current(): Shown | undefined;
	/**
	 * Shows a page, and tells the listeners.
	 *
	 * @param again Whether it is the page that is shown, with other data.
	 */
	show(shown: Shown, again?: boolean): void;
	/**
	 * Calls a function whenever a page is shown: another one, or the same
	 * with its data asked for again (`again`). Returns what ends it.
	 */
	subscribe(listener: (shown: Shown, again: boolean) => void): () => void;
	/**
	 * Takes the page that the server rendered, from the payload in the
	 * document: imports its modules and shows it, with the server's data.
	 * The loads of the browser (`clientLoad`) are for `complete()` to run,
	 * once the renderer has taken the page over: what it takes over was
	 * rendered without them.
	 *
	 * @param rendered Whether the document has the page. Where it has not
	 * (a shell with the page's data) there is nothing to take over, so the
	 * loads of the browser run before the page is shown, and one of them
	 * may redirect: then the answer is the page that it led to, or a URL to
	 * load in full.
	 */
	adopt(payload: PagePayload, url: string, rendered?: true): Promise<Shown>;
	adopt(
		payload: PagePayload,
		url: string,
		rendered: boolean,
	): Promise<Shown | Leave>;
	/**
	 * Runs the loads of the browser for the page that is shown, with the
	 * data that it has: for the page that the server rendered, whose data
	 * is the server's. The page is shown again with what they gave, unless
	 * that is what it had, or another page is shown by then.
	 *
	 * Gives where a load redirected to, which is not followed here.
	 */
	complete(): Promise<{ redirect: string } | undefined>;
	/**
	 * Puts the page of a document together that the server left no payload
	 * in, and shows it: a page that is the browser's to render (the mode
	 * `client`), whose document is a shell. The page is found as a
	 * navigation to the document's own address finds it: by the path, with
	 * its data asked for where it has any, and a redirect followed, so the
	 * page that is shown may be at another URL than the document's.
	 *
	 * Gives a URL to load in full where the server redirected to something
	 * that is no page of the app. What cannot be shown at the document's
	 * own address is not loaded again, since the same shell would come: a
	 * failure outside every level is shown in its place, which is the
	 * renderer's plain boundary, with the status of what the server
	 * answered where it has one that says so, 404 where the browser knows
	 * no page of the path, and 500 otherwise.
	 */
	begin(url: string): Promise<Shown | Leave>;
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
	 *
	 * @param stay Only data takes the place of the page's data: where a
	 * level refused or failed after the form, or another page answered, the
	 * page is shown as it was, with what became of the form. A form that
	 * did not get as far as its server form is one that failed, with the
	 * status of what refused it.
	 */
	submit(id: string, body: FormData, stay?: boolean): Promise<Sent>;
	/**
	 * Asks for the data of the page that is shown again, and shows the
	 * page with it. One request at a time: asked while one is on its way,
	 * it gives that one's answer.
	 *
	 * What comes in the place of data is shown as a navigation to the page
	 * would show it: a level that refused or failed, with its boundary, and
	 * another page that answered. A redirect is said and not followed, and
	 * so is an answer that is nothing of the pages (or none at all): the
	 * page is as it was then, and nothing is loaded in full.
	 *
	 * Gives `undefined` when something else is shown by the time that this
	 * is over (another page, or what came in the place of data), or when no
	 * page is shown.
	 *
	 * @param stay Only data takes the place of data: for anything else that
	 * comes the page stays as it is, and what came is said. What became of
	 * a form that was sent stays known.
	 */
	refetch(stay?: boolean): Promise<Refetched | undefined>;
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
	const listeners = new Set<(shown: Shown, again: boolean) => void>();
	// The data that is being asked for again, and for which page.
	let asking:
		{ from: Shown; result: Promise<Refetched | undefined> } | undefined;

	const report = options.report ?? ((error: unknown) => console.error(error));

	// The before-loads and the loads of the browser (`clientBeforeLoad`,
	// `clientLoad`), for a page of which a level has one. The before-loads
	// run first, one after the other from the outermost, and the loads
	// after them, together. Nothing here waits for the server: a load that
	// asks for its level's data does. Whoever started them says what the
	// server answered (`settle`), or that it was not this page's data
	// (`drop`).
	function loading(
		levels: readonly LevelModule[],
		url: URL,
		params: Readonly<Record<string, string>>,
		signal: AbortSignal | undefined,
		// The server's answer, where it is here before the loads begin.
		here?: PagePayload,
	) {
		if (
			signal?.aborted ||
			!levels.some(
				(level) =>
					typeof level.clientLoad === "function" ||
					typeof level.clientBeforeLoad === "function",
			)
		) {
			return undefined;
		}

		const own = new AbortController();
		let give!: (payload: PagePayload) => void;
		let refuse!: (reason: unknown) => void;
		const server = new Promise<PagePayload>((resolve, reject) => {
			give = resolve;
			refuse = reject;
		});
		// A load that did not ask is not told.
		server.catch(() => {});
		// Whether a load asks for the server's data: yes when the first
		// does, and no when all are done and none did.
		let need!: (asks: boolean) => void;
		const needs = new Promise<boolean>((resolve) => {
			need = resolve;
		});
		const drop = () => {
			own.abort();
			refuse(own.signal.reason);
			need(false);
		};
		signal?.addEventListener("abort", drop, { once: true });

		// The before-loads: what each level's loads have as `locals`, and
		// where one stopped the page, by sending the browser elsewhere or
		// by refusing its level.
		const before = (async (): Promise<
			| { redirect: RedirectOutcome }
			| { locals: object[]; failure?: NonNullable<PagePayload["failure"]> }
		> => {
			const locals: object[] = [];
			let so: object = {};
			for (let index = 0; index < levels.length; index++) {
				const run = levels[index]!.clientBeforeLoad;
				if (typeof run === "function") {
					let value: unknown;
					try {
						value = await (run as (context: unknown) => unknown)({
							params,
							url: new URL(url),
							signal: own.signal,
							locals: so,
						} satisfies ClientBeforeLoadContext);
					} catch (error) {
						// Nobody is told what it did after it was called off.
						if (!own.signal.aborted) report(error);
						return {
							locals,
							failure: { level: index, status: 500, data: undefined },
						};
					}

					if (value instanceof RedirectOutcome) return { redirect: value };
					if (value instanceof RefusedOutcome) {
						return {
							locals,
							failure: {
								level: index,
								status: value.status,
								data: value.data,
							},
						};
					}

					// A copy: what the levels outside were given stays theirs.
					if (value !== undefined && value !== null) so = { ...so, ...value };
				}

				locals.push(so);
			}

			return { locals };
		})();

		const results = levels.map((level, index) => {
			const load = level.clientLoad;
			if (typeof load !== "function") return undefined;

			return before
				.then((began) => {
					// A level that is not going to be shown loads nothing.
					if (
						"redirect" in began ||
						(began.failure && index >= began.failure.level)
					) {
						return undefined;
					}

					return (load as (context: unknown) => unknown)({
						params,
						url: new URL(url),
						signal: own.signal,
						locals: began.locals[index]!,
						served: here && (here.data[index] ?? {}),
						serverData() {
							need(true);
							return server.then((payload) => payload.data[index] ?? {});
						},
					} satisfies ClientLoadContext);
				})
				.then(
					(value) => ({ value }),
					(error: unknown) => ({ error }),
				);
		});
		void Promise.all(results).then(() => need(false));

		return {
			drop,
			needs,
			/**
			 * Whether the before-loads let the page be: not when one sent
			 * the browser elsewhere, for which nothing is asked of the
			 * server.
			 */
			passed: before.then((began) => !("redirect" in began)),
			/**
			 * The page's payload with the data that the loads gave, or the
			 * same payload when they gave what it had. A redirect, when a
			 * before-load or a load said so. Nothing when the signal was
			 * aborted.
			 *
			 * A level that the server refused is shown as the server has
			 * it, unless a before-load here refused one further out.
			 */
			async settle(
				payload: PagePayload,
			): Promise<
				PagePayload | { redirect: string; status: number } | undefined
			> {
				const began = await before;
				if (own.signal.aborted) return undefined;
				if ("redirect" in began) {
					signal?.removeEventListener("abort", drop);
					drop();
					return {
						redirect: began.redirect.to,
						status: began.redirect.status,
					};
				}

				if (
					payload.failure &&
					!(began.failure && began.failure.level < payload.failure.level)
				) {
					signal?.removeEventListener("abort", drop);
					drop();
					return payload;
				}

				give(payload);
				const data = [...payload.data];
				let { failure } = began;
				let changed = false;
				const until = failure ? failure.level : results.length;
				for (let index = 0; index < until; index++) {
					const result = await results[index];
					if (own.signal.aborted) return undefined;
					if (!result) continue;

					if ("error" in result) {
						report(result.error);
						failure = { level: index, status: 500, data: undefined };
						break;
					}

					const { value } = result;
					if (value instanceof RedirectOutcome) {
						signal?.removeEventListener("abort", drop);
						own.abort();
						return { redirect: value.to, status: value.status };
					}

					if (value instanceof RefusedOutcome) {
						failure = { level: index, status: value.status, data: value.data };
						break;
					}

					const props: unknown =
						value instanceof LoadedOutcome ? value.props : (value ?? {});
					if (props !== data[index]) {
						data[index] = props as object;
						changed = true;
					}
				}

				signal?.removeEventListener("abort", drop);
				if (failure) {
					// As the server says it: the levels outside have their
					// data, and the others have none.
					data.length = Math.min(data.length, failure.level);
					return { ...payload, data, failure };
				}

				return changed ? { ...payload, data } : payload;
			},
		};
	}

	const dropped = (loads: Promise<ReturnType<typeof loading>>) =>
		void loads.then((started) => started?.drop());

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

	// The answer of the data route, with its status. For anything else that
	// came in its place (a page of HTML, the answer of a hook or of a host,
	// the data of another build) the status alone, and 0 for nothing at all.
	async function request(
		url: URL,
		signal: AbortSignal | undefined,
	): Promise<{ status: number; payload?: Payload }> {
		let status = 0;
		try {
			const response = await ask(dataPath(url.pathname) + url.search, {
				headers: { accept: "application/json" },
				signal,
			});
			// The status does not say what the answer is: a host of files
			// says 200 for everything that it has, and a failure has its
			// status in the body.
			status = response.status;
			const value: unknown = parse(await response.text());
			return isPayload(value) && value.pages === buildId
				? { status, payload: value }
				: { status };
		} catch {
			return { status };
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
			// The loads of the browser begin when the modules are here, and
			// do not wait for the server.
			const at = url;
			let loads = modules.then(
				([layouts, page]) =>
					loading([...layouts, page], at, found.params, signal),
				() => undefined,
			);

			let payload: PagePayload | undefined;
			let asks = route.data === true;
			if (route.data === "asked" || route.data === "waits") {
				// The loads of the browser say whether the server is asked,
				// or its before-loads when. Without them (a module that is
				// not what the routes were written for) it is, at once.
				const started = await loads;
				asks = started
					? await (route.data === "asked" ? started.needs : started.passed)
					: true;
				if (signal?.aborted) return undefined;
			}

			if (asks) {
				const { status, payload: got } = await request(url, signal);
				if (signal?.aborted) return undefined;
				if (!got) {
					dropped(loads);
					return { ...leave(), status };
				}

				if ("redirect" in got) {
					dropped(loads);
					url = new URL(got.redirect, url);
					continue;
				}

				payload = got;
				if (payload.route !== found.data) {
					// A level declined or rewrote, and another page answered.
					dropped(loads);
					const other =
						typeof payload.route === "number"
							? routes[payload.route]
							: undefined;
					if (!other) return leave();
					modules = modulesOf(other);
					loads = modules.then(
						([layouts, page]) =>
							loading([...layouts, page], at, got.params, signal),
						() => undefined,
					);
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

			const started = await loads;
			if (started) {
				const settled = await started.settle(payload);
				if (!settled) return undefined;
				if ("redirect" in settled) {
					url = new URL(settled.redirect, url);
					continue;
				}

				payload = settled;
			}

			return { url: url.href, layouts, page, payload };
		}

		return { ...leave(), circle: true };
	}

	function show(next: Shown, again = false): void {
		shown = next;
		for (const listener of listeners) listener(next, again);
	}

	async function again(
		from: Shown,
		stay: boolean,
	): Promise<Refetched | undefined> {
		const url = new URL(from.url);
		const found = find("GET", url.pathname);
		const levels = [...from.layouts, from.page];
		// The loads of the browser are asked again as well, beside the
		// server.
		const started = loading(levels, url, from.payload.params, undefined);

		let payload: PagePayload;
		const needed = found.found ? routes[found.data]?.data : false;
		if (
			started && needed === "asked"
				? await started.needs
				: started && needed === "waits"
					? await started.passed
					: needed
		) {
			const { status, payload: got } = await request(url, undefined);
			if (shown !== from) {
				started?.drop();
				return undefined;
			}

			if (!got) {
				started?.drop();
				return { ok: false, status };
			}

			if ("redirect" in got) {
				started?.drop();
				return {
					ok: false,
					status: got.status,
					redirect: new URL(got.redirect, from.url).href,
				};
			}

			if (got.route !== from.payload.route) {
				// A level declined or rewrote, and another page answered.
				started?.drop();
				if (stay) return { ok: false, status };

				const other =
					typeof got.route === "number" ? routes[got.route] : undefined;
				if (!other) return { ok: false, status };
				let layouts, page;
				try {
					[layouts, page] = await modulesOf(other);
				} catch {
					return { ok: false, status };
				}

				const settled = await loading(
					[...layouts, page],
					url,
					got.params,
					undefined,
				)?.settle(got);
				if (settled && "redirect" in settled) {
					return {
						ok: false,
						status: settled.status,
						redirect: new URL(settled.redirect, from.url).href,
					};
				}

				if (shown !== from) return undefined;
				show({ url: from.url, layouts, page, payload: settled ?? got });
				return undefined;
			}

			payload = got;
		} else {
			// Nothing of the server, or nothing that a load of the browser
			// asks it for: what the page has is all that there is, but for
			// what its own loads give.
			if (!started) return { ok: true };
			if (shown !== from) {
				started.drop();
				return undefined;
			}

			payload = payloadWithoutData(
				from.payload.route,
				from.payload.params,
				levels,
			);
		}

		if (started) {
			const settled = await started.settle(payload);
			if (shown !== from || !settled) return undefined;
			if ("redirect" in settled) {
				return {
					ok: false,
					status: settled.status,
					redirect: new URL(settled.redirect, from.url).href,
				};
			}

			payload = settled;
		}

		const { failure } = payload;
		if (failure) {
			if (stay) {
				return { ok: false, status: failure.status, data: failure.data };
			}

			// As a navigation to the page shows it.
			show({ ...from, payload });
			return undefined;
		}

		const { form } = from.payload;
		show({ ...from, payload: form ? { ...payload, form } : payload }, true);
		return { ok: true };
	}

	function adopt(
		payload: PagePayload,
		url: string,
		rendered?: true,
	): Promise<Shown>;
	function adopt(
		payload: PagePayload,
		url: string,
		rendered: boolean,
	): Promise<Shown | Leave>;
	async function adopt(
		payload: PagePayload,
		url: string,
		rendered = true,
	): Promise<Shown | Leave> {
		const route =
			typeof payload.route === "number" ? routes[payload.route] : undefined;
		if (!route) {
			throw new Error(
				`The server rendered the page for a route that the browser's routes do not have: ${String(payload.route)}`,
			);
		}

		const [layouts, page] = await modulesOf(route);
		let adopted: Shown = { url, layouts, page, payload };
		if (!rendered && !payload.failure) {
			const settled = await loading(
				[...layouts, page],
				new URL(url),
				payload.params,
				undefined,
				payload,
			)?.settle(payload);
			if (settled && "redirect" in settled) {
				const result = (await fresh(
					new URL(settled.redirect, url),
					undefined,
				))!;
				if (!("leave" in result)) show(result);
				return result;
			}

			if (settled) adopted = { ...adopted, payload: settled };
		}

		show(adopted);
		return adopted;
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
		async submit(id, body, stay = false) {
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

			if (stay && (got.failure || got.route !== from.payload.route)) {
				// What came is not the page's data: the page is as it was,
				// but for what became of the form.
				const { form } = got;
				if (!form) return { failed: got.failure?.status ?? status };

				const kept: Shown = { ...from, payload: { ...from.payload, form } };
				if (shown === from) show(kept, true);
				return { shown: kept };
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

			let payload: PagePayload = got;
			if (!got.failure) {
				// The page as it is after the form is put together as any
				// page is: with what its own loads give.
				const settled = await loading(
					[...layouts, page],
					new URL(from.url),
					got.params,
					undefined,
					got,
				)?.settle(got);
				if (settled && "redirect" in settled) {
					return { redirect: new URL(settled.redirect, from.url).href };
				}

				payload = settled ?? got;
				if (stay && payload.failure) {
					const { form } = got;
					if (!form) return { failed: payload.failure.status };

					const kept: Shown = {
						...from,
						payload: { ...from.payload, form },
					};
					if (shown === from) show(kept, true);
					return { shown: kept };
				}
			}

			const next: Shown = { url: from.url, layouts, page, payload };
			if (shown === from) show(next);
			return { shown: next };
		},

		refetch(stay = false) {
			const from = shown;
			if (!from) return Promise.resolve(undefined);
			// Whoever asked first said whether the page stays.
			if (asking?.from === from) return asking.result;

			const result = again(from, stay).finally(() => {
				if (asking?.result === result) asking = undefined;
			});
			asking = { from, result };
			return result;
		},

		async begin(url) {
			const from = new URL(url);
			let result = (await fresh(from, undefined))!;
			if ("leave" in result) {
				// Another address, which the server may have something at.
				if (result.leave !== from.href && !result.circle) return result;

				const { status } = result;
				result = {
					url: from.href,
					layouts: [],
					page: {},
					payload: {
						pages: buildId,
						route: -1,
						params: {},
						data: [],
						common: {},
						failure: {
							level: -1,
							status:
								status !== undefined && status >= 400
									? status
									: status === undefined && !routeOf(from)
										? 404
										: 500,
							data: undefined,
						},
					},
				};
			}

			show(result);
			return result;
		},

		adopt,

		async complete() {
			const from = shown;
			if (!from || from.payload.failure) return undefined;

			const settled = await loading(
				[...from.layouts, from.page],
				new URL(from.url),
				from.payload.params,
				undefined,
				from.payload,
			)?.settle(from.payload);
			if (!settled || shown !== from) return undefined;
			if ("redirect" in settled) {
				return { redirect: new URL(settled.redirect, from.url).href };
			}

			if (settled !== from.payload) {
				// The same page with other data, or a level that refused, as
				// a navigation to the page shows it.
				show({ ...from, payload: settled }, !settled.failure);
			}

			return undefined;
		},
	};
}
