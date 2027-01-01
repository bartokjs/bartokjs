// How a component of Preact reaches the navigation: a context that both
// halves of the renderer put around a page.
import {
	createContext,
	h,
	type ComponentChildren,
	type ComponentType,
	type VNode,
} from "preact";
import { useContext, useEffect, useLayoutEffect, useState } from "preact/hooks";
import {
	actionOf,
	formValues,
	locationOf,
	type FormIssue,
	type Forms,
	type FormValues,
	type Markups,
	type NavigateOptions,
	type Navigation,
	type Reach,
	type Refetch,
	type RefetchError,
	type RefetchOptions,
	type RequestContext,
	type ServerForm,
} from "@bartokjs/pages/renderer";

const NavigationContext = createContext<Navigation | undefined>(undefined);
const FormsContext = createContext<Forms | undefined>(undefined);
const RefetchContext = createContext<Refetch | undefined>(undefined);
const MarkupsContext = createContext<Markups | undefined>(undefined);
// The URL of the page that the components are parts of, where it is not
// the navigation's to say: in the browser.
const PageContext = createContext<string | undefined>(undefined);
// The path parameters of that page.
const ParamsContext = createContext<
	Readonly<Record<string, string>> | undefined
>(undefined);
// The pattern of that page's path.
const PatternContext = createContext<string | undefined>(undefined);
// The URL that the page was rendered for.
const RenderedContext = createContext<string | undefined>(undefined);
// What the page reaches that is the request's on the server: its context,
// and the app's services, which are read from it when a component asks, so
// that a request whose page reads none creates none.
const RequestContextContext = createContext<
	Pick<Reach, "context" | "services"> | undefined
>(undefined);

/**
 * What `<ClientOnly>` asks the browser's half of the renderer. The server's
 * half has none.
 */
export interface Browser {
	/**
	 * Returns whether the page is on the screen: `false` until the browser
	 * has hydrated the server's page, and `true` from the start for a page
	 * that the browser renders by itself.
	 */
	mounted(): boolean;
	/**
	 * The `Suspense` of `preact/compat`, in an app whose parts wait
	 * (`suspense: true`).
	 */
	Suspense?: ComponentType<{
		fallback: ComponentChildren;
		children?: ComponentChildren;
	}>;
}

const BrowserContext = createContext<Browser | undefined>(undefined);

/** Wraps an element in the context that `<ClientOnly>` reads. */
export function inBrowser(browser: Browser, children: VNode<any>): VNode<any> {
	return h(BrowserContext.Provider, { value: browser }, children);
}

/** Returns the browser's half of the renderer, or `undefined` on the server. */
export function useBrowser(): Browser | undefined {
	return useContext(BrowserContext);
}

/**
 * Wraps an element in the contexts that a page's components use: the
 * navigation, the forms, the refetching, the `markup()` values, and the
 * page's URL, its path parameters, the pattern of its route, and the URL
 * that it was rendered for.
 *
 * @param page The URL of the page that the element renders, in the browser.
 * @param params The path parameters of that page, in the browser.
 * @param pattern The pattern of that page's route, in the browser.
 * @param rendered The URL that the page was rendered for, in the browser.
 */
export function within(
	reach: Reach,
	children: VNode<any>,
	page?: string,
	params: Readonly<Record<string, string>> = reach.params,
	pattern: string = reach.pattern,
	rendered: string = reach.rendered,
): VNode<any> {
	return withNavigation(
		reach.navigation,
		h(
			FormsContext.Provider,
			{ value: reach.forms },
			h(
				RefetchContext.Provider,
				{ value: reach.refetch },
				h(
					MarkupsContext.Provider,
					{ value: reach.markups },
					h(
						PageContext.Provider,
						{ value: page },
						h(
							ParamsContext.Provider,
							{ value: params },
							h(
								PatternContext.Provider,
								{ value: pattern },
								h(
									RenderedContext.Provider,
									{ value: rendered },
									// In the browser's tree too, where it has nothing.
									h(RequestContextContext.Provider, { value: reach }, children),
								),
							),
						),
					),
				),
			),
		),
	);
}

/** Wraps an element in the navigation's context. */
export function withNavigation(
	navigation: Navigation,
	children: VNode<any>,
): VNode<any> {
	return h(NavigationContext.Provider, { value: navigation }, children);
}

/** Returns the navigation of the component's page. */
export function useNavigation(): Navigation {
	const navigation = useContext(NavigationContext);
	if (!navigation) {
		throw new Error("useNavigation() was called outside a page");
	}

	return navigation;
}

/** Returns the `markup()` values of the component's page. */
export function useMarkups(): Markups {
	const markups = useContext(MarkupsContext);
	if (!markups) {
		throw new Error("<Markup> was rendered outside a page");
	}

	return markups;
}

/** Result of `useLocation()`. */
export interface UseLocationResult {
	/**
	 * The URL of the component's page. From the page's first render on, it is
	 * the component's own page, even while the previous page is still on the
	 * screen.
	 */
	current: URL;
	/**
	 * The URL of the page that is being navigated to, if any. For the
	 * components of that page itself, `pending` is `undefined`.
	 */
	pending: URL | undefined;
	/**
	 * The URL that the page was rendered for, without a fragment. It is
	 * `current` unless the document is shown at another address: after a
	 * rewrite on the server, it has the rewrite's target, and in a document
	 * that a build wrote and a host sends at other addresses, as a static
	 * site's `404.html`, it is the URL that the build asked for. The path
	 * parameters, the pattern and the data are of this URL. The server and
	 * the browser render with the same value, so a component can render what
	 * depends on it, where it has to read `current` in an effect.
	 */
	rendered: URL;
}

/**
 * Returns the URL of the component's page, and the URL of the page that is
 * being navigated to. The component is rendered again when either changes.
 */
export function useLocation(): UseLocationResult {
	const navigation = useNavigation();
	const page = useContext(PageContext);
	const rendered = useContext(RenderedContext);
	const [location, setLocation] = useState(navigation.location());

	useEffect(() => {
		const update = () => setLocation(navigation.location());
		// What changed between the render and this.
		update();
		return navigation.subscribe(update);
	}, [navigation]);

	const { current, pending } = locationOf(location, page);
	return {
		current: new URL(current),
		pending: pending === undefined ? undefined : new URL(pending),
		rendered: new URL(rendered ?? current),
	};
}

/**
 * Returns the path parameters of the component's page, such as `slug` on the
 * page `links/[slug].page.tsx`. The values are percent-decoded.
 *
 * The type parameter is the type of the parameters. Given a page's or a
 * layout's type from the generated routes, as in
 * `useParams<Levels["links/[slug].page"]>()`, the hook returns that
 * level's parameters, so the type follows the file's name. Any other type
 * is what the caller claims for the parameters, as in
 * `useParams<{ slug: string }>()`. Nothing checks either against the page
 * that the component is rendered on.
 */
export function useParams<Params = Record<string, string>>(): Readonly<
	ParamsOf<Params>
> {
	const params = useContext(ParamsContext);
	if (!params) {
		throw new Error("useParams() was called outside a page");
	}

	return params as Readonly<ParamsOf<Params>>;
}

/**
 * Returns the pattern of the route of the component's page, in Bartok's
 * notation: `/links/{slug}` on the page `links/[slug].page.tsx`, at every
 * URL of the page. A layout's component is rendered for many pages, and
 * the pattern identifies the page. With localized routes, a language
 * switcher in a layout passes it to `site.alternates()`:
 * `site.alternates(usePattern<Pattern>(), useParams())`.
 *
 * The type parameter is the type of the result. `Pattern` from the
 * generated routes is the union of the pages' patterns. Nothing checks it
 * against the page that the component is rendered on.
 */
export function usePattern<Pattern extends string = string>(): Pattern {
	const pattern = useContext(PatternContext);
	if (pattern === undefined) {
		throw new Error("usePattern() was called outside a page");
	}

	return pattern as Pattern;
}

/**
 * Returns the context of the request that the page is rendered for, on the
 * server, and `undefined` in the browser. Pass it to a query's `run()`,
 * which then works on both sides:
 * `search.run(useRequestContext(), { text })`.
 *
 * On the server, it is Bartok's context as the page's hooks left it. The
 * type parameter is the type of the result, such as a level's context from
 * the generated routes (`Levels["…"]["ctx"]`). Nothing checks it against
 * the page that the component is rendered on.
 *
 * The browser's first render has `undefined`, as every later one has. So a
 * component must not render what it reads from the context, since the
 * browser would not render the same.
 */
export function useRequestContext<
	Context extends RequestContext = RequestContext,
>(): Context | undefined {
	return useContext(RequestContextContext)?.context as Context | undefined;
}

/**
 * Returns the app's services, by their names: the request's on the server,
 * and the browser's in the browser. The type parameter is the type of the
 * result, which the generated routes export as `Services`:
 * `useServices<Services>()`. It has the services that both sides have.
 *
 * The services are what the factories of `serverServices` and
 * `clientServices` return, the app's and the plugins'. On the server, they
 * are created when the first of them is read for the request.
 */
export function useServices<
	Services extends object = Record<string, unknown>,
>(): Services {
	const reach = useContext(RequestContextContext);
	if (!reach) throw new Error("useServices() was called outside a page");
	return reach.services as Services;
}

/**
 * Returns a function that navigates to a URL, as a clicked `Link` does. A page
 * of the app is shown without a full page load, and any other URL is loaded as
 * a new document.
 *
 * The function returns nothing, and does not wait for the page.
 * `useLocation().pending` is the URL of the page that is loading.
 */
export function useNavigate(): (
	to: string | URL,
	options?: NavigateOptions,
) => void {
	return useNavigation().navigate;
}

/** Result of `useForm()`. */
export interface UseFormResult<Data, Refusal> {
	/**
	 * Props of the `<form>` element: `<form {...form.props}>`. They submit the
	 * form to the server form. Without a script, the browser submits the form
	 * itself. With a script, the form is submitted without a full page load.
	 */
	props: {
		method: "post";
		action: string;
		onSubmit(event: Event): void;
	};
	/** Whether the form is being submitted. */
	pending: boolean;
	/**
	 * Return value of the server form's function, after it accepted the form.
	 */
	data: Data | undefined;
	/**
	 * Error of a rejected form: its status, and the data that the function
	 * refused with (`data`) or the issues that the server form's schema
	 * reported (`issues`). The status is 0 when the server did not respond.
	 */
	error:
		| {
				status: number;
				data: Refusal | undefined;
				issues?: readonly FormIssue[];
		  }
		| undefined;
	/**
	 * Field values of a rejected form that the browser submitted itself, and
	 * that came back as a new document. They are the fields' initial values, as
	 * in `defaultValue={form.values.get("email")}`, so that the fields keep
	 * what was typed. Only has the fields that the server form keeps
	 * (`serverForm(schema, fn, { keepValues })`), and is empty otherwise.
	 */
	values: FormValues;
}

/** Options of `useForm()`. */
export interface UseFormOptions {
	/**
	 * Keeps the page as it is, except for the form's result, when the page
	 * itself is refused or fails after a form that a script submitted. An
	 * example is a form to sign in again, on a page whose visitor is signed
	 * out, after a wrong password. Without `stay`, the page is shown as it came
	 * back, with its boundary. A redirect is followed either way.
	 */
	stay?: boolean | undefined;
}

/**
 * Returns the props that submit a `<form>` to a server form (`serverForm()`),
 * and the result of the last submission. The component is rendered again when
 * the result changes.
 *
 * A form's result is available until another page is shown, and only to the
 * forms of the same server form.
 */
export function useForm<Data, Refusal>(
	form: ServerForm<Data, Refusal>,
	options: UseFormOptions = {},
): UseFormResult<Data, Refusal> {
	const forms = useContext(FormsContext);
	if (!forms) {
		throw new Error("useForm() was called outside a page");
	}

	const { current } = useLocation();
	const [, setTick] = useState(0);
	useEffect(() => {
		const update = () => setTick((tick) => tick + 1);
		// What changed between the render and this.
		update();
		return forms.subscribe(update);
	}, [forms]);

	const { id } = form;
	const result = forms.result();
	const mine = result?.id === id ? result : undefined;

	return {
		props: {
			method: "post",
			action: actionOf(current, id),
			onSubmit(event) {
				event.preventDefault();
				const element = event.currentTarget as HTMLFormElement;
				const { submitter } = event as SubmitEvent;
				void forms.submit(
					id,
					// The button that sent the form is a part of it.
					new FormData(element, submitter),
					options.stay,
				);
			},
		},
		pending: forms.pending(id),
		values: formValues(mine),
		data: mine?.ok ? (mine.data as Data) : undefined,
		error:
			mine && !mine.ok
				? {
						status: mine.status,
						data: mine.data as Refusal | undefined,
						...(mine.issues && { issues: mine.issues }),
					}
				: undefined,
	};
}

/** Result of `useRefetch()`. */
export interface UseRefetchResult {
	/**
	 * Requests the data of all the page's levels again, and shows the page with
	 * it. Resolves to `error` (below) when the response is not page data, and
	 * to `undefined` otherwise.
	 *
	 * A call while a request is in flight resolves with the next request,
	 * which is sent when that one has ended. The data is never from before the
	 * call.
	 */
	refetch(): Promise<RefetchError | undefined>;
	/** Whether the data is being requested. */
	refetching: boolean;
	/**
	 * Last response that was not page data, when the page stayed as it was: its
	 * status (0 when no response came), and, with `stay`, the data that a level
	 * refused with and the redirect's target. The component handles it, for
	 * example with a dialog over the page when the session ended.
	 */
	error: RefetchError | undefined;
}

/**
 * Refetches the page's data: when the returned `refetch()` is called, and
 * automatically when the options ask for it (at an interval, when the visitor
 * returns to the tab, when the network is back). The component is rendered
 * again when the state changes.
 *
 * The state belongs to the page, and not to the component. Every component that
 * calls `useRefetch()` gets the same state, and only one request is in flight
 * at a time.
 *
 * A response that is not page data is shown as a navigation to the page would
 * show it: a redirect is followed, and a level that refused or failed shows its
 * boundary. With `stay`, only data replaces data. After any other response, the
 * page stays as it was, and `error` describes the response.
 */
export function useRefetch(options: RefetchOptions = {}): UseRefetchResult {
	const refetch = useContext(RefetchContext);
	if (!refetch) {
		throw new Error("useRefetch() was called outside a page");
	}

	const [state, setState] = useState(refetch.state());
	useEffect(() => {
		const update = () => setState(refetch.state());
		// What changed between the render and this.
		update();
		return refetch.subscribe(update);
	}, [refetch]);

	const { interval, onFocus, onReconnect, minAge, stay } = options;
	useEffect(() => {
		if (interval === undefined && !onFocus && !onReconnect && !stay) return;
		return refetch.watch({ interval, onFocus, onReconnect, minAge, stay });
	}, [refetch, interval, onFocus, onReconnect, minAge, stay]);

	return {
		refetch: refetch.refetch,
		refetching: state.refetching,
		error: state.error,
	};
}

/** Result of `useNavigationBlocker()`. */
export type NavigationBlocker =
	| { isBlocking: false; leave?: undefined; stay?: undefined }
	| {
			/**
			 * `true` while a navigation is held back and waits for `leave()` or
			 * `stay()`.
			 */
			isBlocking: true;
			/**
			 * Lets the held navigation continue, and sets `isBlocking` to
			 * `false`.
			 */
			leave(): void;
			/** Stays on the page. */
			stay(): void;
	  };

/**
 * Holds back navigations to another page while `condition` is true, for a page
 * with changes that would be lost. When a navigation is held, the component is
 * rendered again with `isBlocking: true`, so that it can ask the visitor. The
 * visitor's answer calls `leave()` or `stay()`.
 *
 * While `condition` is true, the browser also shows its own confirmation dialog
 * before the document is unloaded.
 */
export function useNavigationBlocker(condition: boolean): NavigationBlocker {
	const navigation = useNavigation();
	const [held, setHeld] = useState<{ leave: () => void } | undefined>();

	// Before the browser paints, and not some time after: what is on the
	// screen to be lost is guarded from the moment that it is there. An
	// effect of Preact's runs a frame later, and a reader (or a test) that
	// goes back at once would be gone.
	useLayoutEffect(() => {
		if (!condition) return;
		return navigation.block((leave) => setHeld({ leave }));
	}, [navigation, condition]);

	if (!held) return { isBlocking: false };
	return {
		isBlocking: true,
		leave() {
			setHeld(undefined);
			held.leave();
		},
		stay() {
			setHeld(undefined);
		},
	};
}

// The parameters that a type parameter of `useParams()` says: those of a
// level of the generated routes (`Levels[…]`, whose `ctx` has them), or
// the type itself.
type ParamsOf<Given> = Given extends {
	readonly ctx: { readonly params: infer Params };
}
	? Params
	: Given;
