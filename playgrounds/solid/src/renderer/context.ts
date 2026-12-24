// How a component of Solid reaches the navigation: one context that both
// halves of the renderer put around a page. What changes of it in the
// browser is given as accessors, so that a component which reads one is
// told when it changes. On the server they are what the request said.
import {
	createContext,
	createMemo,
	onSettled,
	useContext,
	type Accessor,
} from "solid-js";
import { createComponent, type JSX } from "@solidjs/web";
import {
	actionOf,
	formValues,
	locationOf,
	type FormIssue,
	type FormValues,
	type Locations,
	type NavigateOptions,
	type Reach,
	type RefetchError,
	type RefetchOptions,
	type RefetchState,
	type ServerForm,
} from "@bartokjs/pages/renderer";

/** What a page's components reach, with what changes of it as accessors. */
export interface Reached {
	readonly reach: Reach;
	/** The navigation's locations. */
	readonly location: Accessor<Locations>;
	/**
	 * Read for its changes alone: it changes when a form's result or a pending
	 * submission does.
	 */
	readonly forms: Accessor<unknown>;
	/** The state of the refetching. */
	readonly refetch: Accessor<RefetchState>;
	/**
	 * The URL of the page that the components are parts of, where it is not the
	 * navigation's to say: in the browser.
	 */
	readonly page: Accessor<string | undefined>;
}

const ReachedContext = createContext<Reached>();

/** Returns what the server renders a page with: nothing of it changes. */
export function still(reach: Reach): Reached {
	return {
		reach,
		location: () => reach.navigation.location(),
		forms: () => undefined,
		refetch: () => reach.refetch.state(),
		page: () => undefined,
	};
}

/** Puts the context that a page's components use around `children`. */
export function within(
	reached: Reached,
	children: () => JSX.Element,
): JSX.Element {
	return createComponent(ReachedContext, {
		value: reached,
		get children() {
			return children();
		},
	});
}

/** Returns what the component's page reaches. */
export function useReached(): Reached {
	return useContext(ReachedContext);
}

/** Result of `useLocation()`. Both properties are reactive. */
export interface UseLocationResult {
	/**
	 * The URL of the component's page. From the page's first render on, it is
	 * the component's own page, even while the previous page is still on the
	 * screen.
	 */
	readonly current: URL;
	/**
	 * The URL of the page that is being navigated to, if any. For the
	 * components of that page itself, `pending` is `undefined`.
	 */
	readonly pending: URL | undefined;
}

/**
 * Returns the URL of the component's page, and the URL of the page that is
 * being navigated to. Read them where they are used: each is reactive.
 */
export function useLocation(): UseLocationResult {
	const { location, page } = useReached();
	// Strings first: a URL is made again only when its address changes.
	const current = createMemo(() => locationOf(location(), page()).current);
	const pending = createMemo(() => locationOf(location(), page()).pending);
	const currentUrl = createMemo(() => new URL(current()));
	const pendingUrl = createMemo(() => {
		const url = pending();
		return url === undefined ? undefined : new URL(url);
	});

	return {
		get current() {
			return currentUrl();
		},
		get pending() {
			return pendingUrl();
		},
	};
}

/**
 * Returns a function that navigates to a URL, as a clicked `Link` does. A page
 * of the app is shown without a full page load, and any other URL is loaded as
 * a new document.
 */
export function useNavigate(): (
	to: string | URL,
	options?: NavigateOptions,
) => Promise<boolean> {
	return useReached().reach.navigation.navigate;
}

/** Result of `useForm()`. Everything but `props` itself is reactive. */
export interface UseFormResult<Data, Refusal> {
	/**
	 * Props of the `<form>` element: `<form {...form.props}>`. They submit the
	 * form to the server form. Without a script, the browser submits the form
	 * itself. With a script, the form is submitted without a full page load.
	 */
	readonly props: {
		readonly method: "post";
		readonly action: string;
		onSubmit(event: SubmitEvent): void;
	};
	/** Whether the form is being submitted. */
	readonly pending: boolean;
	/**
	 * Return value of the server form's function, after it accepted the form.
	 */
	readonly data: Data | undefined;
	/**
	 * Error of a rejected form: its status, and the data that the function
	 * refused with (`data`) or the issues that the server form's schema
	 * reported (`issues`). The status is 0 when the server did not respond.
	 */
	readonly error:
		| {
				status: number;
				data: Refusal | undefined;
				issues?: readonly FormIssue[];
		  }
		| undefined;
	/**
	 * Field values of a rejected form that the browser submitted itself, and
	 * that came back as a new document.
	 */
	readonly values: FormValues;
}

/** Options of `useForm()`. */
export interface UseFormOptions {
	/**
	 * Keeps the page as it is, except for the form's result, when the page
	 * itself is refused or fails after a form that a script submitted.
	 */
	stay?: boolean | undefined;
}

/**
 * Returns the props that submit a `<form>` to a server form (`serverForm()`),
 * and the result of the last submission.
 */
export function useForm<Data, Refusal>(
	form: ServerForm<Data, Refusal>,
	options: UseFormOptions = {},
): UseFormResult<Data, Refusal> {
	const { reach, forms: changed } = useReached();
	const { forms } = reach;
	const location = useLocation();
	const { id } = form;

	const mine = createMemo(() => {
		changed();
		const result = forms.result();
		return result?.id === id ? result : undefined;
	});
	const pending = createMemo(() => {
		changed();
		return forms.pending(id);
	});
	const error = createMemo(() => {
		const result = mine();
		return result && !result.ok
			? {
					status: result.status,
					data: result.data as Refusal | undefined,
					...(result.issues && { issues: result.issues }),
				}
			: undefined;
	});

	return {
		props: {
			method: "post",
			get action() {
				return actionOf(location.current, id);
			},
			onSubmit(event) {
				event.preventDefault();
				void forms.submit(
					id,
					// The button that sent the form is a part of it.
					new FormData(event.currentTarget as HTMLFormElement, event.submitter),
					options.stay,
				);
			},
		},
		get pending() {
			return pending();
		},
		get values() {
			return formValues(mine());
		},
		get data() {
			const result = mine();
			return result?.ok ? (result.data as Data) : undefined;
		},
		get error() {
			return error();
		},
	};
}

/** Result of `useRefetch()`. `refetching` and `error` are reactive. */
export interface UseRefetchResult {
	/**
	 * Requests the data of all the page's levels again, and shows the page with
	 * it.
	 */
	refetch(): Promise<RefetchError | undefined>;
	/** Whether the data is being requested. */
	readonly refetching: boolean;
	/** Last response that was not page data, when the page stayed as it was. */
	readonly error: RefetchError | undefined;
}

/**
 * Refetches the page's data: when the returned `refetch()` is called, and
 * automatically when the options ask for it. The options are read once.
 */
export function useRefetch(options: RefetchOptions = {}): UseRefetchResult {
	const { reach, refetch: state } = useReached();
	const { refetch } = reach;

	const { interval, onFocus, onReconnect, stay } = options;
	if (interval !== undefined || onFocus || onReconnect || stay) {
		// In the browser alone, once the component is on the screen, and
		// until it is gone.
		onSettled(() => refetch.watch(options));
	}

	return {
		refetch: refetch.refetch,
		get refetching() {
			return state().refetching;
		},
		get error() {
			return state().error;
		},
	};
}
