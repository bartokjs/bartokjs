import { useEffect, useRef, useState } from "preact/hooks";
import { Link, useNavigate } from "@bartokjs/preact";
import { search, type SearchIndex, type SearchResult } from "./search.ts";

// Which part of the documentation a result is in, by its address: two pages
// can have the same title (the Hooks chapter of the guide, and the Hooks
// page of the reference).
const PARTS = [
	["/docs/pages", "Bartok Pages"],
	["/docs/guide/", "Guide"],
	["/docs/reference/", "Reference"],
	["/docs/recipes/", "Recipes"],
	["/docs/extending/", "Extending Bartok"],
	["/docs", "Bartok"],
] as const;

function partOf(url: string): string {
	return PARTS.find(([prefix]) => url.startsWith(prefix))![1];
}

// The index, once the search has been opened: the browser asks for it
// once, whichever page's header asked first.
let loading: Promise<SearchIndex> | undefined;

/**
 * The search of the documentation: a button in the header that opens a
 * dialog. The index is a file of its own, which the browser asks for when
 * the dialog is first opened (`virtual:search-index`, see Vite's config),
 * and the search itself runs in the browser.
 */
export function Search() {
	const dialog = useRef<HTMLDialogElement>(null);
	const [index, setIndex] = useState<SearchIndex>();
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(0);
	const navigate = useNavigate();

	function open() {
		if (!dialog.current || dialog.current.open) return;
		// Empty each time it opens. The dialog's `close` event comes too late
		// to empty it: after the dialog was opened again, when that is soon.
		setQuery("");
		setSelected(0);
		dialog.current.showModal();
		loading ??= import("virtual:search-index").then((module) => module.default);
		void loading.then(setIndex);
	}

	function close() {
		dialog.current?.close();
	}

	// A slash anywhere but in a field, or Ctrl or Command with K, opens it.
	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			const typing =
				event.target instanceof HTMLElement &&
				(event.target.isContentEditable ||
					/^(?:INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName));
			const slash = event.key === "/" && !typing;
			const withK =
				event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey);
			if (!slash && !withK) return;
			event.preventDefault();
			open();
		}

		addEventListener("keydown", onKeyDown);
		return () => {
			removeEventListener("keydown", onKeyDown);
		};
	}, []);

	const results: SearchResult[] = index ? search(index, query) : [];
	const chosen = results[Math.min(selected, results.length - 1)];

	function onKeyDown(event: KeyboardEvent) {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			const count = results.length || 1;
			setSelected((Math.min(selected, count - 1) + step + count) % count);
		} else if (event.key === "Enter" && chosen) {
			event.preventDefault();
			close();
			void navigate(chosen.url);
		}
	}

	return (
		<>
			{/* Named here: a narrow screen shows the icon alone. */}
			<button
				class="search-open"
				type="button"
				aria-label="Search"
				aria-keyshortcuts="/"
				onClick={open}
			>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					<circle cx="10.5" cy="10.5" r="6.5" />
					<path d="M15.5 15.5 21 21" />
				</svg>
				<span>Search</span>
				<kbd aria-hidden="true">/</kbd>
			</button>
			<dialog
				ref={dialog}
				class="search"
				aria-label="Search the documentation"
				// A click outside the box is a click on the dialog itself.
				onClick={(event) => {
					if (event.target === dialog.current) close();
				}}
			>
				<input
					type="text"
					inputMode="search"
					enterKeyHint="go"
					placeholder="Search the documentation"
					aria-label="Search the documentation"
					autocomplete="off"
					spellcheck={false}
					aria-controls="search-results"
					aria-activedescendant={
						chosen && `search-result-${results.indexOf(chosen)}`
					}
					value={query}
					onInput={(event) => {
						setQuery(event.currentTarget.value);
						setSelected(0);
					}}
					onKeyDown={onKeyDown}
				/>
				{results.length > 0 ? (
					<ul id="search-results" role="listbox">
						{results.map((result, at) => (
							<li
								key={result.url}
								id={`search-result-${at}`}
								role="option"
								aria-selected={result === chosen}
								onMouseMove={() => {
									setSelected(at);
								}}
							>
								<Link href={result.url} tabIndex={-1} onClick={close}>
									<strong>{result.heading || result.title}</strong>
									<span>
										{partOf(result.url)}
										{result.heading && ` › ${result.title}`}
									</span>
								</Link>
							</li>
						))}
					</ul>
				) : (
					<p>
						{!index
							? "Loading…"
							: query.trim()
								? "Nothing found."
								: "Type a word, or the name of a function or an option."}
					</p>
				)}
			</dialog>
		</>
	);
}
