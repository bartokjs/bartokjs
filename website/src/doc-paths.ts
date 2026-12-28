// Where a Markdown file of the repository is on the site, and the other way
// around. Vite's config imports this too, for the paths that the build
// writes as files, so nothing here is Vite's or the server's alone.

/** Where the site is. */
export const ORIGIN = "https://bartokjs.dev";

export const REPOSITORY = "https://github.com/bartokjs/bartokjs";
const BLOB = `${REPOSITORY}/blob/main/`;
const RAW = "https://raw.githubusercontent.com/bartokjs/bartokjs/main/";

/**
 * The folders of documentation, each with the path that its contents page
 * (`README.md`) has on the site. A folder whose path is inside another's
 * comes first.
 */
export const FOLDERS = [
	{ folder: "packages/pages/docs", at: "/docs/pages", name: "Bartok Pages" },
	{ folder: "packages/bartokjs/docs", at: "/docs", name: "Bartok" },
] as const;

export type Folder = (typeof FOLDERS)[number];

/**
 * The repository's readme. The home page says what it says, so a link to it
 * is a link to the home page.
 */
export const HOME = "readme.md";

/**
 * Returns the site's path for a Markdown file, by the file's path in the
 * repository, or `undefined` for a file that the site does not show.
 */
export function pathOfFile(file: string): string | undefined {
	if (file === HOME) return "/";
	if (!file.endsWith(".md")) return undefined;

	for (const { folder, at } of FOLDERS) {
		if (!file.startsWith(`${folder}/`)) continue;
		const rest = file.slice(folder.length, -".md".length);
		// A folder's `README.md` is at the folder's own path.
		return at + rest.replace(/\/README$/, "");
	}

	return undefined;
}

/** Returns the folder of documentation that a path of the site is in. */
export function folderOfPath(path: string): Folder | undefined {
	return FOLDERS.find(({ at }) => path === at || path.startsWith(`${at}/`));
}

/**
 * Returns the files that can be at a path of the site, the likelier one
 * first: `guide/routes.md` and `guide/routes/README.md` for
 * `/docs/guide/routes`.
 */
export function filesOfPath(path: string): string[] {
	const found = folderOfPath(path);
	if (!found) return [];

	const rest = path.slice(found.at.length);
	return rest
		? [`${found.folder}${rest}.md`, `${found.folder}${rest}/README.md`]
		: [`${found.folder}/README.md`];
}

/**
 * Returns a function that makes the ID of each heading of one page, in the
 * page's order, as GitHub writes it: the text in lower case without its
 * punctuation, with a hyphen for each space, and a number after an ID that
 * the page has already. A link to a heading in the Markdown files has that
 * ID, and so has a result of the search.
 */
export function headingIds(): (text: string) => string {
	const seen = new Map<string, number>();
	return (text) => {
		const id = text
			.toLowerCase()
			.replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
			.replaceAll(" ", "-");
		const count = seen.get(id) ?? 0;
		seen.set(id, count + 1);
		return count ? `${id}-${count}` : id;
	};
}

/**
 * Returns the URL that a link or an image of a Markdown file has on the
 * site.
 *
 * - A link to a file that the site shows is the file's path on the site,
 *   whether it is relative or a URL of the file on GitHub.
 * - A relative link to another file of the repository is the file's URL on
 *   GitHub.
 * - Any other URL is returned as it is.
 *
 * @param url The URL as the Markdown has it.
 * @param from Path of the Markdown file in the repository.
 */
export function siteUrl(
	url: string,
	from: string,
	kind: "link" | "image",
): string {
	let target: string;
	if (url.startsWith(BLOB)) {
		target = url.slice(BLOB.length);
	} else if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(url)) {
		return url;
	} else {
		const resolved = new URL(url, `file:///${from}`);
		target = resolved.pathname.slice(1) + resolved.search + resolved.hash;
	}

	const [, file = "", rest = ""] = /^([^?#]*)(.*)$/.exec(target)!;
	const path = pathOfFile(file);
	if (path !== undefined) return path + rest;
	if (url.startsWith(BLOB)) return url;
	return (kind === "image" ? RAW : BLOB) + target;
}

/**
 * Returns the path of the Markdown that the site serves for a page of the
 * documentation: the page's own path with `.md` after it.
 */
export function markdownPath(path: string): string {
	return `${path}.md`;
}

/**
 * Returns the URL that a link or an image of a Markdown file has in the
 * Markdown that the site serves. It is a whole URL, so that the text means
 * the same wherever it is pasted.
 *
 * - A link to a file that the site shows goes to that file's Markdown on
 *   the site.
 * - A link to a heading of the same file is returned as it is.
 * - Any other link is what {@link siteUrl} makes of it.
 *
 * @param url The URL as the Markdown has it.
 * @param from Path of the Markdown file in the repository.
 */
export function markdownUrl(url: string, from: string): string {
	if (url.startsWith("#")) return url;

	const kind = /\.(?:svg|png|jpe?g|gif|webp)$/i.test(url) ? "image" : "link";
	const onSite = siteUrl(url, from, kind);
	if (!onSite.startsWith("/")) return onSite;

	const [, path = "", rest = ""] = /^([^?#]*)(.*)$/.exec(onSite)!;
	// The home page has no Markdown of its own.
	return ORIGIN + (path === "/" ? path : markdownPath(path)) + rest;
}
