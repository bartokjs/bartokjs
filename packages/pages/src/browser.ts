// The client in a document: it reads what the server left in the page,
// has the renderer take the page over, and tells it whenever the client
// shows another page. It is also what the navigation has for a browser.
// Everything else is in `client.ts` and `navigation.ts`, and what knows a
// UI library is the renderer.
import { parse } from "devalue";
import {
	createClient,
	type ClientRoute,
	type Find,
	type LevelModule,
	type Shown,
} from "./client.ts";
import {
	createHead,
	HEAD_END_NAME,
	keyOf,
	takesNonce,
	type HeadHost,
	type Tag,
} from "./head.ts";
import {
	hot,
	HOT_DATA_EXPORTS,
	HOT_EXPORTS,
	HOT_MODULE,
	sameExport,
} from "./hot.ts";
import {
	createNavigation,
	type BrowserNavigation,
	type Host,
	type Scroll,
} from "./navigation.ts";
import { setCaller } from "./call.ts";
import { withoutAction, type FormResult, type Forms } from "./form.ts";
import {
	documentMarkupsIn,
	MARKUP_ATTRIBUTE,
	MARKUP_REST_ID,
	MARKUP_REVIVERS,
	type MarkupHost,
} from "./markup.ts";
import {
	BUILD_ID_NAME,
	NONCE_PROPERTY,
	renderedUrlOf,
	type PagePayload,
} from "./payload.ts";
import { headOf, plan, thrownAt, type Level, type Part } from "./plan.ts";
import type { ClientHooks, ClientServicesFactory } from "./plugin.ts";
import { createRefetch, type RefetchHost } from "./refetch.ts";
import type { BrowserRenderer } from "./renderer.ts";
import { showThrown } from "./thrown.ts";

export interface StartOptions {
	/** The pages, from the browser's generated routes. */
	routes: readonly ClientRoute[];
	/** The function that finds a path's page, from the same file. */
	find: Find;
	/** The renderer of the pages, from the same file. */
	renderer: BrowserRenderer;
	/**
	 * The plugins' hooks for the browser, from the same file. `start()`
	 * throws without them when a plugin has hooks for the browser.
	 */
	hooks?: readonly ClientHooks[];
	/**
	 * The factories of the browser's services, from the same file.
	 * `start()` throws without them when the app or a plugin has services
	 * for the browser.
	 */
	services?: readonly ClientServicesFactory[];
}

// Whether the browser's generated routes have hooks of plugins.
let hooked = false;
// And whether they have services.
let serviced = false;

/**
 * Returns the factories as they are, and records that the browser has
 * services. The browser's generated routes call it with the factories that
 * they export, so that `start()` throws when the browser entry does not
 * pass them on.
 */
export function browserServices<
	Factories extends readonly ClientServicesFactory[],
>(factories: Factories): Factories {
	serviced = true;
	return factories;
}

/**
 * Returns the hooks as they are, and records that plugins have hooks for the
 * browser. The browser's generated routes call it with the hooks that they
 * export, so that `start()` throws when the browser entry does not pass the
 * hooks on.
 */
export function pluginHooks<Hooks extends readonly ClientHooks[]>(
	hooks: Hooks,
): Hooks {
	hooked = true;
	return hooks;
}

/**
 * Starts the pages in the browser: imports the modules of the page that the
 * payload names, and has the renderer hydrate the root element. After that,
 * a link of the app shows its page without a full page load.
 *
 * The page is the one that the payload names, and not the one that the path
 * matches, since the server can render a page other than the path's first.
 *
 * A document can be a shell, for a client-rendered page. Its root element
 * is then empty, and the renderer renders into it. A document can also have
 * no payload. The page is then found by the document's URL, as a navigation
 * to the URL would find it, and its data is requested.
 *
 * The plugins' `beforeStart` hooks run before any of that, one after the
 * other.
 */
export async function start(options: StartOptions): Promise<BrowserNavigation> {
	const { renderer, hooks = [], services: factories = [], ...rest } = options;
	if (hooked && options.hooks === undefined) {
		throw new Error(
			"Plugins have hooks for the browser, and `start()` was not given them. Pass `hooks` from the browser's generated routes: `start({ routes, find, renderer, hooks })`",
		);
	}

	if (serviced && options.services === undefined) {
		throw new Error(
			"The app has services for the browser, and `start()` was not given them. Pass `services` from the browser's generated routes: `start({ routes, find, renderer, hooks, services })`",
		);
	}

	// The browser's services: made once, the plugins' and then the app's,
	// before anything that may read one.
	const services: object = {};
	for (const create of factories) Object.assign(services, create());

	for (const hook of hooks) await hook.beforeStart?.({ services });
	// The plugins' components around every page, the first one's outermost.
	const around = hooks.flatMap(({ wrap }) => (wrap ? [wrap] : []));
	// In development: what an edited level has for the exports that are no
	// components, each by which module it is.
	const edited = new Map<unknown, Record<string, unknown>>();
	const which = (module: LevelModule) =>
		(module as Record<string, unknown>)[HOT_MODULE];
	// The components stay those of the module that was imported: the UI
	// library's refresh knows them, and renders what they are now.
	const latest = (module: LevelModule): LevelModule => {
		const over = edited.get(which(module));
		return over ? { ...module, ...over } : module;
	};
	const block = document.getElementById("bartok-pages-data");
	const payload = block
		? (parse(block.textContent, MARKUP_REVIVERS) as PagePayload)
		: undefined;
	const client = createClient({
		...rest,
		// The document says which build it is of. A script that said it would
		// have another name after every build, and so would those that import
		// it. The `index.html` of a single-page app says none, and its pages
		// ask no server.
		buildId:
			payload?.pages ??
			document.querySelector<HTMLMetaElement>(`meta[name="${BUILD_ID_NAME}"]`)
				?.content,
		origin: location.origin,
		reload: (url) => location.assign(url),
		report,
		services,
		...(import.meta.env.DEV && { latest }),
	});
	const root = document.getElementById("root")!;
	// A shell has nothing in its root. So has a page of which the server
	// rendered nothing at all, where there is nothing to take over either.
	// The `index.html` of a single-page app may have a line break or a
	// comment in its root, which the server never writes.
	const rendered = [...root.childNodes].some(
		(node) =>
			node.nodeType === Node.ELEMENT_NODE ||
			(node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== ""),
	);
	// Whether the page is the server's still: its own loads (`clientLoad`)
	// run once it is taken over, and not before, so that what is taken
	// over is what the server rendered.
	let servers = false;

	// The functions of the server that the page calls are asked from
	// where the page is. Said before the first page is there: a load of
	// the browser may call one for a document that the server did not
	// load, when nothing is shown yet and nothing navigates.
	const live: { navigation?: BrowserNavigation } = {};
	setCaller({
		params: () => client.current()?.payload.params ?? {},
		route: () => {
			const route = client.current()?.payload.route;
			return typeof route === "number" ? route : undefined;
		},
		find: (path) => {
			const found = options.find("GET", path);
			return found.found
				? { route: found.data, params: found.params }
				: undefined;
		},
		url: () => live.navigation?.location().current ?? location.href,
		go: (url) => {
			const { navigation } = live;
			if (!navigation) return location.replace(url);
			navigation.navigate(url, {
				replace: url === navigation.location().current,
			});
		},
	});

	let begun;
	if (payload) {
		// A document that answered a form which the browser sent by itself
		// has the name of the server form in its address. The page is where
		// the form was sent from, and the address says so from here on:
		// loading it again asks for the page, and sends nothing a second
		// time.
		if (payload.form) {
			history.replaceState(history.state, "", withoutAction(location.href));
		}

		// Of a shell with the page's data the loads of the browser run
		// here, and one may send the browser elsewhere.
		begun = await client.adopt(payload, location.href, rendered);
		servers = rendered;
	} else {
		begun = await client.begin(location.href);
	}

	if ("leave" in begun) {
		// The server, or a load of the browser, redirected to what is no
		// page of the app. This document is on its way out, and nothing
		// more is done in it.
		location.replace(begun.leave);
		return new Promise(() => {});
	}

	// Redirected to another page: that is where the browser is.
	if (begun.url !== location.href) {
		history.replaceState(history.state, "", begun.url);
	}

	const navigation = createNavigation({ client, host: browserHost() });
	live.navigation = navigation;

	// The forms: which are on their way, and what became of the last one.
	// That is in the payload of the page that is shown, unless the server
	// did not answer it with one.
	const formListeners = new Set<() => void>();
	const sending = new Map<string, number>();
	let unanswered: FormResult | undefined;
	const tellForms = () => {
		for (const listener of formListeners) listener();
	};
	client.subscribe((_shown, again) => {
		// A page whose data was asked for again is the page that the form
		// was sent on.
		if (!again) unanswered = undefined;
		tellForms();
	});
	const forms: Forms = {
		result: () => unanswered ?? client.current()?.payload.form,
		pending: (id) => sending.has(id),
		subscribe(listener) {
			formListeners.add(listener);
			return () => void formListeners.delete(listener);
		},
		async submit(id, body, stay) {
			sending.set(id, (sending.get(id) ?? 0) + 1);
			unanswered = undefined;
			tellForms();
			try {
				const sent = await client.submit(id, body, stay);
				if ("redirect" in sent) {
					// In the place of this page when it is where the form was:
					// the page after the form, and not one more of it.
					await navigation["~navigate"](sent.redirect, {
						replace: sent.redirect === navigation.location().current,
					});
				} else if ("failed" in sent) {
					unanswered = { id, ok: false, status: sent.failed };
				} else if (sent.reload && client.current() === sent.shown) {
					// Not `location.reload()`, which may send a form again where the
					// document answered one. Without the fragment, with which the
					// browser would only scroll.
					const url = new URL(sent.shown.url);
					url.hash = "";
					location.replace(url);
				}
			} finally {
				const left = sending.get(id)! - 1;
				if (left > 0) sending.set(id, left);
				else sending.delete(id);
				tellForms();
			}
		},
	};
	const refetch = createRefetch({
		client,
		host: browserRefetchHost(),
		go: (url) =>
			navigation["~navigate"](url, {
				replace: url === navigation.location().current,
			}),
	});
	const head = createHead(browserHeadHost());
	// What the page's levels say of the head, from the data that the page
	// is rendered with. For the page that the server wrote it is what the
	// server made of the same, so nothing in the document changes.
	const showHead = (shown: Shown) => {
		try {
			// In development a level may have been edited since.
			const now = import.meta.env.DEV
				? latest
				: (module: LevelModule) => module;
			head.show(
				headOf(
					shown.layouts.map(now) as readonly Level[],
					now(shown.page) as Level,
					shown.payload,
					shown.url,
				),
			);
		} catch (error) {
			// A page is still a page with the head of the one before it.
			console.error(error);
		}
	};

	// Made once for each page that is shown, and not for each one who asks.
	// Which page a list of parts is of is kept, for when the renderer says
	// that it is on the screen: the page that the client shows, and the
	// page as the parts show it, which has a failure of the browser's own
	// where a part threw while it was rendered.
	const pages = new WeakMap<readonly Part[], { shown: Shown; as: Shown }>();
	const partsOf = (shown: Shown, as = shown) => {
		const made = [
			...around,
			...plan(
				as.layouts as readonly Level[],
				as.page as Level,
				as.payload,
				renderer.Boundary,
			),
		];
		pages.set(made, { shown, as });
		return made;
	};

	// Whether the data of the page that is shown was requested for a
	// `markup()` value.
	let missed = false;
	let parts = partsOf(client.current()!);
	// Whether a boundary is shown for what a part threw here.
	let thrown = false;
	const partsListeners = new Set<() => void>();
	client.subscribe((shown, again) => {
		if (!again) missed = false;
		parts = partsOf(shown);
		thrown = false;
		for (const listener of partsListeners) listener();
	});

	// The pattern of a page's path, as the browser's routes have it. A page
	// that is none of them has none: a document without a payload that the
	// server answered with a failure.
	const patternOf = (shown: Shown | undefined): string => {
		const route = shown?.payload.route;
		return (
			(typeof route === "number" ? options.routes[route] : undefined)
				?.pattern ?? ""
		);
	};

	// The URL that a page was rendered for. A page that the browser made
	// itself was made for the address that it is shown at, and so was a shell,
	// which has no payload of the server's.
	const renderedOf = (shown: Shown | undefined): string =>
		shown
			? renderedUrlOf(shown.payload, shown.url)
			: renderedUrlOf({}, navigation.location().current);

	renderer.mount(
		root,
		{
			current: () => parts,
			subscribe(listener) {
				partsListeners.add(listener);
				return () => void partsListeners.delete(listener);
			},
			url: (list) =>
				pages.get(list)?.shown.url ?? navigation.location().current,
			params: (list) =>
				pages.get(list)?.shown.payload.params ??
				client.current()?.payload.params ??
				{},
			pattern: (list) => patternOf(pages.get(list)?.shown ?? client.current()),
			rendered: (list) =>
				renderedOf(pages.get(list)?.shown ?? client.current()),
			committed(done) {
				const page = pages.get(done);
				// The head first: a page is not there before its title is.
				if (page) showHead(page.as);
				if (import.meta.env.DEV) warnWithoutTitle();

				// The plugins hear of a page once, when it is first on the
				// screen, and not when it is shown again with other data.
				if (page && navigation.committed(page.shown)) {
					for (const hook of hooks) {
						try {
							hook.onNavigation?.(new URL(page.shown.url));
						} catch (error) {
							// A page is shown all the same.
							report(error);
						}
					}
				}

				if (servers) {
					servers = false;
					void client
						.complete()
						.then(
							(leaving) =>
								leaving &&
								navigation.navigate(leaving.redirect, { replace: true }),
						);
				}
			},
			failed(list, index, error) {
				// Nobody else is told of it: the renderer caught it.
				report(error);

				const page = pages.get(list);
				// Something else is shown by now.
				if (list !== parts || !page) return;
				// A plugin's own component threw: there is nothing to show in
				// its place, and nothing is inside it any more.
				if (index < around.length) return;
				const { layouts, page: module, payload } = page.as;
				const failure = thrownAt(
					layouts as readonly Level[],
					module as Level,
					payload,
					index - around.length,
					error,
				);
				if (!failure) return;

				// The same page still, to the client and to the navigation:
				// it is shown again as it was meant when the client shows
				// it again, or another.
				parts = partsOf(page.shown, {
					...page.as,
					payload: { ...payload, failure },
				});
				thrown = true;
				for (const listener of partsListeners) listener();
			},
		},
		{
			navigation,
			forms,
			refetch,
			services,
			get params() {
				return client.current()?.payload.params ?? {};
			},
			get pattern() {
				return patternOf(client.current());
			},
			get rendered() {
				return renderedOf(client.current());
			},
			// A value whose HTML the document does not have: the page's data
			// has it. Requested once for a page, when the document has
			// arrived in full and what renders now is done.
			markups: documentMarkupsIn(
				browserMarkupHost(() => {
					if (missed) return;
					missed = true;
					const ask = () => void refetch.refetch();
					if (document.readyState === "loading") {
						document.addEventListener("DOMContentLoaded", ask, { once: true });
					} else {
						setTimeout(ask, 0);
					}
				}),
			),
		},
		rendered,
	);

	if (import.meta.env.DEV) {
		// What was thrown on the server for the page that is shown, or by the
		// server form that it answers, is said over it: the page itself is
		// as it will be when the app is built.
		const tell = (shown: Shown) => {
			const thrown =
				shown.payload.failure?.thrown ?? shown.payload.form?.thrown;
			if (thrown) showThrown(thrown);
		};
		tell(client.current()!);
		client.subscribe(tell);

		// A module was edited while a boundary stands for what a part threw
		// here, which the edit may have been made for. The document is
		// loaded again: the UI library's refresh would render the boundary
		// again, and what threw is not among the parts any more.
		hot().updated = () => {
			if (thrown) location.reload();
		};

		// A level was edited. Its components are the business of the UI
		// library's refresh. What else the pages read of it they show
		// themselves: the head is said again, and where what the data is
		// made with is no longer the same, the page is put together again,
		// with its data where it has any (the server's module was edited
		// too).
		hot().changed = (next) => {
			const shown = client.current();
			const was =
				shown &&
				[...shown.layouts, shown.page].find(
					(level) => which(level) === which(next),
				);
			const same =
				was !== undefined &&
				HOT_DATA_EXPORTS.every((name) =>
					sameExport((was as Record<string, unknown>)[name], next[name]),
				);

			edited.set(
				which(next),
				Object.fromEntries(HOT_EXPORTS.map((name) => [name, next[name]])),
			);
			if (!was) return;
			showHead(shown);
			if (same) return;

			void client.prepare(shown.url).then((again) => {
				if (again && !("leave" in again) && client.current() === shown) {
					client.show(again);
				}
			});
		};

		// A module that the server runs was edited: a load function, or
		// something that one imports, which may be in no module of the
		// browser. The page's data may be different now, so the page is
		// loaded again with it. Of two edits in a row, the later one's data
		// is shown.
		let heard = 0;
		let asked = 0;
		hot().serverChanged = (at) => {
			if (at === heard) return;
			heard = at;
			const shown = client.current();
			if (!shown) return;

			const mine = ++asked;
			void client.prepare(shown.url).then((again) => {
				if (
					again &&
					!("leave" in again) &&
					mine === asked &&
					client.current() === shown
				) {
					client.show(again);
				}
			});
		};
	}

	return navigation;
}

// Says an error as the browser says one that nothing caught: in the
// console, and to whoever listens for the window's `error`, as what
// collects an app's errors does.
function report(error: unknown): void {
	if (typeof reportError === "function") reportError(error);
	else console.error(error);
}

let warned = false;

// A page without a title is shown by its address, in a tab and in what a
// search finds. Said once, where it is being written.
function warnWithoutTitle(): void {
	if (warned || document.title !== "") return;
	warned = true;
	console.warn(
		`The page at ${location.pathname} has no title. A layout or the page ` +
			`can give one: export const head = { title: "..." }.`,
	);
}

// What the head's tags may be
const HEAD_TAGS = new Set([
	"title",
	"meta",
	"link",
	"style",
	"script",
	"noscript",
]);

/** Returns the document's head, in the shape that `createHead()` needs. */
export function browserHeadHost(): HeadHost<Element> {
	const { head } = document;
	const mark = () => head.querySelector(`meta[name="${HEAD_END_NAME}"]`);

	const setAll = (
		element: Element,
		set: Readonly<Record<string, string>>,
		remove: readonly string[],
	) => {
		for (const name of remove) element.removeAttribute(name);
		for (const name in set) element.setAttribute(name, set[name]!);
	};

	// The nonce of the document's content security policy, where the server
	// wrote one. The property has it: a browser empties the attribute.
	const nonce = document.querySelector<HTMLMetaElement>(
		`meta[property="${NONCE_PROPERTY}"]`,
	)?.nonce;
	// As the server writes it, on a tag that takes one: a policy with a
	// nonce lets nothing else run or apply.
	const sign = (element: Element, tag: Tag) => {
		if (nonce && takesNonce(tag.name, tag.attributes)) {
			(element as HTMLElement).nonce = nonce;
		}
	};

	return {
		read() {
			const end = mark();
			const found: { tag: Tag; element: Element }[] = [];
			// Without the mark nothing is known to be the head's.
			if (!end) return found;

			for (const element of head.children) {
				if (element === end) break;
				const name = element.localName;
				if (!HEAD_TAGS.has(name)) continue;

				const attributes: Record<string, string> = {};
				for (const { name, value } of element.attributes) {
					// The server's, on a tag that takes one: no declaration
					// says it, so a tag is the same without it.
					if (name === "nonce") continue;
					attributes[name] = value;
				}
				found.push({
					element,
					tag: {
						name,
						key: keyOf(name, attributes),
						attributes,
						text:
							name === "meta" || name === "link"
								? undefined
								: (element.textContent ?? ""),
					},
				});
			}

			return found;
		},

		create(tag) {
			const element = document.createElement(tag.name);
			setAll(element, tag.attributes, []);
			sign(element, tag);
			if (tag.text !== undefined) element.textContent = tag.text;
			return element;
		},

		update(element, from, to) {
			setAll(
				element,
				to.attributes,
				Object.keys(from.attributes).filter((name) => !(name in to.attributes)),
			);
			// A link that became one to a style sheet, say.
			sign(element, to);
			if (to.text !== undefined && to.text !== from.text) {
				element.textContent = to.text;
			}
		},

		place(element, before) {
			const next = before ?? mark();
			if (next) next.before(element);
			else head.append(element);
		},

		remove: (element) => element.remove(),

		attributes(of, set, remove) {
			setAll(
				of === "html" ? document.documentElement : document.body,
				set,
				remove,
			);
		},

		classNames(of, add, remove) {
			const { classList } =
				of === "html" ? document.documentElement : document.body;
			classList.remove(...remove);
			classList.add(...add);
		},
	};
}

/** Returns the window, in the shape that the navigation needs (a `Host`). */
export function browserHost(): Host {
	// Where a page is scrolled to is seen to here: an entry of the history
	// is a page of the app, which the browser knows nothing of.
	history.scrollRestoration = "manual";

	const scrollers = () =>
		document.querySelectorAll<HTMLElement>("[data-bartok-pages-scroll-id]");

	// What a screen reader reads out when a page came: a region that is
	// there before anything is said in it, since one that is added with its
	// text is not read by every reader. It is outside the root, where no
	// renderer looks, and takes no room.
	const announcer = document.createElement("div");
	announcer.id = "bartok-pages-announcer";
	announcer.setAttribute("aria-live", "assertive");
	announcer.setAttribute("aria-atomic", "true");
	announcer.style.cssText =
		"position:absolute;left:0;top:0;width:1px;height:1px;overflow:hidden;" +
		"clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";
	document.body.append(announcer);

	return {
		url: () => location.href,
		state: () => history.state as unknown,
		push: (state, url) => history.pushState(state, "", url),
		replace: (state, url) => history.replaceState(state, "", url),
		go: (delta) => history.go(delta),
		confirmLeave(on) {
			if (on) addEventListener("beforeunload", askBeforeLeaving);
			else removeEventListener("beforeunload", askBeforeLeaving);
		},
		onPop: (listener) => addEventListener("popstate", listener),
		onLeave: (listener) => addEventListener("pagehide", listener),

		load(url, replace) {
			if (replace) location.replace(url);
			else location.assign(url);
		},

		// A browser may refuse the storage altogether.
		storage: {
			get(key) {
				try {
					return sessionStorage.getItem(key) ?? undefined;
				} catch {
					return undefined;
				}
			},
			set(key, value) {
				try {
					sessionStorage.setItem(key, value);
				} catch {
					// Then a page that is come back to starts at its top.
				}
			},
		},

		scroll() {
			const elements: NonNullable<Scroll["elements"]> = {};
			for (const element of scrollers()) {
				elements[element.dataset.bartokPagesScrollId!] = [
					element.scrollLeft,
					element.scrollTop,
				];
			}

			return { x: scrollX, y: scrollY, elements };
		},

		scrollTo(scroll, fragment) {
			let named: Element | null = null;
			if (!scroll && fragment.length > 1) {
				try {
					named = document.getElementById(
						decodeURIComponent(fragment.slice(1)),
					);
				} catch {
					// Not a name.
				}
			}

			if (named) named.scrollIntoView();
			else scrollTo(scroll?.x ?? 0, scroll?.y ?? 0);

			for (const element of scrollers()) {
				const [x, y] = scroll?.elements?.[
					element.dataset.bartokPagesScrollId!
				] ?? [0, 0];
				element.scrollTo(x, y);
			}
		},

		base(url) {
			let base = document.head.querySelector("base");
			if (!base) {
				base = document.createElement("base");
				document.head.prepend(base);
			}

			base.href = url;
		},

		focus() {
			// What a page asks to have the focus gets it. Otherwise the
			// document does, so that the next Tab begins at its top, as it
			// does in a document that was just loaded.
			const wanted = document.querySelector<HTMLElement>("[autofocus]");
			if (wanted) {
				wanted.focus();
				return;
			}

			const { body } = document;
			const before = body.getAttribute("tabindex");
			body.tabIndex = -1;
			body.focus({ preventScroll: true });
			if (before === null) body.removeAttribute("tabindex");
			else body.setAttribute("tabindex", before);
		},

		announce() {
			// The title, as for a document that was loaded: the head of the
			// page that came is there by now. A page without one is said by
			// its path.
			announcer.textContent = document.title || location.pathname;
		},
	};
}

/**
 * Returns the document, in the shape that the `markup()` values need (a
 * `MarkupHost`).
 *
 * @param missing Called when the document does not have a value's HTML.
 */
export function browserMarkupHost(missing: () => void): MarkupHost {
	return {
		rendered: (id) =>
			document.querySelector(`[${MARKUP_ATTRIBUTE}="${id}"]`)?.innerHTML,
		rest: () => document.getElementById(MARKUP_REST_ID)?.textContent,
		missing,
	};
}

/**
 * Returns the window, in the shape that refetching needs (a `RefetchHost`).
 */
export function browserRefetchHost(): RefetchHost {
	return {
		now: () => Date.now(),
		visible: () => document.visibilityState === "visible",
		onFocus(listener) {
			addEventListener("focus", listener);
			document.addEventListener("visibilitychange", () => {
				if (document.visibilityState === "visible") listener();
			});
		},
		onOnline: (listener) => addEventListener("online", listener),
		timer(run, ms) {
			const id = setTimeout(run, ms);
			return () => clearTimeout(id);
		},
	};
}

// The browser asks in its own words. An older one wants the event's value
// set as well.
function askBeforeLeaving(event: BeforeUnloadEvent): void {
	event.preventDefault();
	// oxlint-disable-next-line typescript/no-deprecated -- The older browsers' way.
	event.returnValue = true;
}
