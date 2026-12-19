// How a component of React reaches the navigation: a context that both
// halves of the renderer put around a page.
import {
	createContext,
	createElement,
	useContext,
	useEffect,
	useLayoutEffect,
	useState,
	type SyntheticEvent,
	type ReactElement,
} from "react";
import {
	actionOf,
	formValues,
	locationOf,
	type FormIssue,
	type Forms,
	type FormValues,
	type NavigateOptions,
	type Navigation,
	type Reach,
	type Refetch,
	type RefetchError,
	type RefetchOptions,
	type ServerForm,
} from "@bartokjs/pages/renderer";

const NavigationContext = createContext<Navigation | undefined>(undefined);
const FormsContext = createContext<Forms | undefined>(undefined);
const RefetchContext = createContext<Refetch | undefined>(undefined);
// The URL of the page that the components are parts of, where it is not
// the navigation's to say: in the browser.
const PageContext = createContext<string | undefined>(undefined);

/**
 * An element with what a page's components reach around it.
 *
 * @param page The URL of the page that the element is, in the browser.
 */
export function within(
	reach: Reach,
	children: ReactElement,
	page?: string,
): ReactElement {
	return withNavigation(
		reach.navigation,
		createElement(
			FormsContext.Provider,
			{ value: reach.forms },
			createElement(
				RefetchContext.Provider,
				{ value: reach.refetch },
				createElement(PageContext.Provider, { value: page }, children),
			),
		),
	);
}

/** An element with the navigation around it. */
export function withNavigation(
	navigation: Navigation,
	children: ReactElement,
): ReactElement {
	return createElement(
		NavigationContext.Provider,
		{ value: navigation },
		children,
	);
}

/** The navigation of the page that the component is on. */
export function useNavigation(): Navigation {
	const navigation = useContext(NavigationContext);
	if (!navigation) {
		throw new Error("There is no navigation here: not inside a page");
	}

	return navigation;
}

/** Where the app is, and where it is going. */
export interface UseLocationResult {
	/**
	 * The URL of the page that the component is on: its own page's from its
	 * first render, also while the page before it is still on the screen.
	 */
	current: URL;
	/**
	 * The URL of the page that is on its way, when one is. To that page's
	 * own components nothing is on its way.
	 */
	pending: URL | undefined;
}

/**
 * The URL of the page that the component is on, and of the one that is on
 * its way. The component is rendered again when either changes.
 */
export function useLocation(): UseLocationResult {
	const navigation = useNavigation();
	const page = useContext(PageContext);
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
	};
}

/**
 * Goes to a URL, as a `Link` does when it is clicked: a page of the app
 * without loading a document, and anything else by loading it.
 */
export function useNavigate(): (
	to: string | URL,
	options?: NavigateOptions,
) => Promise<boolean> {
	return useNavigation().navigate;
}

/** What `useForm` gives. */
export interface UseFormResult<Data, Refusal> {
	/**
	 * What the form is given: `<form {...form.props}>`. With them the form
	 * is sent to the server form, by the browser itself where no script
	 * runs, and without loading a document where one does.
	 */
	props: {
		method: "post";
		action: string;
		onSubmit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>): void;
	};
	/** Whether the form is on its way. */
	pending: boolean;
	/** What the function returned, after a form that it took. */
	data: Data | undefined;
	/**
	 * A form that was not taken: the status, and what the function refused
	 * with (`data`) or what the server form's schema found wrong (`issues`).
	 * A status of 0 is a form that the server did not answer.
	 */
	error:
		| {
				status: number;
				data: Refusal | undefined;
				issues?: readonly FormIssue[];
		  }
		| undefined;
	/**
	 * What the form had in its fields when it was sent and not taken, where
	 * the browser sent it by itself and the page is a new document: for
	 * `defaultValue={form.values.get("email")}`, so that what was typed is
	 * there again. It has the fields that the server form keeps
	 * (`serverForm(schema, fn, { keepValues })`), and none otherwise.
	 */
	values: FormValues;
}

/** What `useForm` can be told. */
export interface UseFormOptions {
	/**
	 * The page stays as it is after a form that a script sent, but for what
	 * became of the form, where the page itself is refused or fails after
	 * it: a form to sign in again, on a page whose reader is signed out,
	 * that was given the wrong password. Without it the page is shown as
	 * it came back, with its boundary. A redirect is followed either way.
	 */
	stay?: boolean | undefined;
}

/**
 * What a `<form>` needs to be sent to a server form (`serverForm()`), and
 * what became of the one that was sent. The component is rendered again
 * when that changes.
 *
 * What became of a form is known until another page is shown, and to the
 * forms of that server form alone.
 */
export function useForm<Data, Refusal>(
	form: ServerForm<Data, Refusal>,
	options: UseFormOptions = {},
): UseFormResult<Data, Refusal> {
	const forms = useContext(FormsContext);
	if (!forms) {
		throw new Error("There are no forms here: not inside a page");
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
				const element = event.currentTarget;
				const { submitter } = event.nativeEvent;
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

/** What `useRefetch` gives. */
export interface UseRefetchResult {
	/**
	 * Asks for the page's data again, all of its levels', and shows the
	 * page with it. Resolves to what came where that was not data (the
	 * `error` below), and to nothing otherwise.
	 */
	refetch(): Promise<RefetchError | undefined>;
	/** Whether the data is being asked for. */
	refetching: boolean;
	/**
	 * What came the last time, where it was not data and the page is as it
	 * was: the status (0 when nothing came), and for a page that stays
	 * (`stay`) what a level refused with and where the server redirected
	 * to. What to do is the component's: a session that ended can be a
	 * dialog over the page.
	 */
	error: RefetchError | undefined;
}

/**
 * The page's data, asked for again: by the function that this gives, and
 * by itself when the options say so (every so often, when the document is
 * looked at again, when the network is back). The component is rendered
 * again when the state changes.
 *
 * It is the page's and not the component's: every component that asks is
 * given the same state, and one request is on its way at a time.
 *
 * What comes in the place of data is what a navigation to the page would
 * show: a redirect is followed, and a level that refused or failed has its
 * boundary. With `stay` only data takes the place of data: after anything
 * else the page is as it was, and `error` says what came.
 */
export function useRefetch(options: RefetchOptions = {}): UseRefetchResult {
	const refetch = useContext(RefetchContext);
	if (!refetch) {
		throw new Error("There is nothing to refetch here: not inside a page");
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

/** What `useNavigationBlocker` gives. */
export type NavigationBlocker =
	| { isBlocking: false; leave?: undefined; stay?: undefined }
	| {
			/** A navigation is held back, and waits for one of the two. */
			isBlocking: true;
			/** Lets it go on. The blocking is over then. */
			leave(): void;
			/** Stays on the page. */
			stay(): void;
	  };

/**
 * Holds navigations to another page back while the condition is true, for
 * a page with something on it that would be lost. When one is held, the
 * component is rendered again with `isBlocking`, to ask its reader, and
 * `leave` or `stay` is what the answer calls.
 *
 * While the condition is true the browser asks before the document is
 * left as well, in its own words.
 */
export function useNavigationBlocker(condition: boolean): NavigationBlocker {
	const navigation = useNavigation();
	const [held, setHeld] = useState<{ leave: () => void } | undefined>();

	// Before the browser paints, and not some time after: what is on the
	// screen to be lost is guarded from the moment that it is there. An
	// effect may run a frame later, and a reader (or a test) that goes back
	// at once would be gone.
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
