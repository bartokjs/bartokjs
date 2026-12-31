import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix } from "node:path";
import { RouteMatcher } from "bartokjs";
import { generate } from "bartokjs/compiler";
import {
	normalizePath,
	parseSync,
	type BuildEnvironmentOptions,
	type Plugin,
	type ResolvedConfig,
	type ViteDevServer,
} from "vite";
import { HEAD_END_NAME } from "../head.ts";
import { hotCode, HOT_SERVER_EVENT } from "../hot.ts";
import type { TrailingSlash } from "../payload.ts";
import { assets, type BuildApi } from "./assets.ts";
import { headersFile } from "./headers-file.ts";
import { prerender, type PrerenderOptions } from "./prerender.ts";
import { removeExports, removeExportsFrom } from "./remove-exports.ts";
import {
	GONE_EXPORT,
	isPastKeeping,
	isUsedIn,
	nameServerForms,
	serverFormScanner,
	serverOnlyForBrowser,
	stubServerForms,
	type ScannedForm,
	type ServerFormScanner,
} from "./server-forms.ts";
import {
	exportedNames,
	namesAlone,
	sideFilter,
	type SideFiles,
} from "./sides.ts";

/** A page, as a plugin provides it. */
export interface Route {
	/** The pattern of the page's route, in Bartok's notation. */
	pattern: string;
	/** The path of the page's module from Vite's root, with forward slashes. */
	page: string;
	/** The modules of the page's layouts, the outermost first. */
	layouts?: readonly string[];
	/**
	 * The name of the page's renderer. Optional when the plugins provide only
	 * one renderer.
	 */
	renderer?: string;
	/**
	 * The page's rendering mode. By default, `"hydrate"`: the server renders
	 * the page, and the browser hydrates it. With `"client"`, the browser
	 * renders the page, and the server sends a document with an empty root
	 * element. The server build then has no component of the page, and none of
	 * a layout whose pages are all client-rendered, so those modules can import
	 * what only a browser can load.
	 *
	 * With `"none"`, the file is not a page of the app, and the generated
	 * routes do not have it. A plugin still provides such a file, so that a
	 * server function has no route when its module is the file, or is under a
	 * layout that only has such files.
	 */
	mode?: "hydrate" | "client" | "none";
	/**
	 * Whether a `client` page's document has the page's data and head. Without
	 * this option, none of the page's code runs for the document, and the
	 * browser requests the data. See `load` of `PageOptions`.
	 */
	data?: boolean;
}

/**
 * A renderer, as a plugin provides it: two modules that each export `renderer`,
 * a `ServerRenderer` and a `BrowserRenderer`.
 */
export interface Renderer {
	/** The name that a page uses for the renderer. */
	name: string;
	/** The server's module: an absolute file path, or a package specifier. */
	server: string;
	/** The browser's module, in the same form. */
	browser: string;
	/**
	 * A module that the browser runs before any page or layout, in the same
	 * form, for a library's tooling that must load first, such as React's fast
	 * refresh. It is imported for its side effects, and exports nothing.
	 */
	preamble?: string;
}

/** A page with its renderer and the name of the plugin that provided it. */
export interface ResolvedRoute extends Omit<Route, "renderer" | "mode"> {
	mode?: "hydrate" | "client";
	layouts: readonly string[];
	renderer: Renderer;
	plugin: string;
}

/**
 * The API that a Vite plugin exposes as `api.bartokPages`, to provide pages or
 * a renderer, and to be notified of all pages.
 */
export interface PagesApi {
	/**
	 * Returns the plugin's pages. Called at the start, and again after
	 * `changed()`.
	 */
	routes?(config: ResolvedConfig): readonly Route[] | Promise<readonly Route[]>;
	/**
	 * Called once, in development only. The plugin calls `changed` whenever its
	 * pages, or their modules' exports, may have changed. Every plugin's
	 * `routes()` is then called again, shortly after.
	 */
	watch?(changed: () => void, server: ViteDevServer): void;
	/** Called with every plugin's pages, each time the pages are collected. */
	routesResolved?(routes: readonly ResolvedRoute[]): void | Promise<void>;
	/**
	 * Returns the names that a page or a layout exports once it is compiled,
	 * for a file that is not a `.js`, `.jsx`, `.ts`, or `.tsx` file. The
	 * routes are generated before any plugin compiles such a file, so the
	 * plugin for the file's format reports its exports from the source.
	 * Without a report, the generated routes only have the file's component.
	 *
	 * Called each time the routes are generated, and again when the file is
	 * compiled: the build fails when the compiled module's `serverHooks`,
	 * `serverBeforeLoad`, `serverLoad`, `load`, `clientLoad`, `beforeLoad`,
	 * `clientBeforeLoad`, or `common` is not as reported. When several plugins have this function,
	 * the names of the first plugin that returns any are used.
	 *
	 * @param file The path of the file from Vite's root, with forward slashes.
	 * @param source The text of the file.
	 * @returns The names of the exports, or `undefined` for a file of a
	 *   format that the plugin does not compile. The component (`default`)
	 *   is implied, and a name that a page or a layout cannot export is
	 *   ignored. `exportsOf()` returns the names for JavaScript, such as the
	 *   output of the format's compiler.
	 */
	levelExports?(
		file: string,
		source: string,
	): Iterable<string> | undefined | Promise<Iterable<string> | undefined>;
	/**
	 * A renderer for the pages, the plugin's own or another package's. Its
	 * `preamble` can be a function of Vite's resolved config, for a preamble
	 * that depends on the app's other plugins.
	 */
	renderer?: Omit<Renderer, "preamble"> & {
		preamble?: string | ((config: ResolvedConfig) => string | undefined);
	};
	/**
	 * Hooks on the server for every page: a module that exports a Bartok
	 * chain. The chain's hooks run before the hooks of the outermost layout,
	 * for a page's document, for its data, for a form, and for a mutation or
	 * a query. The types of every level have what the chain adds to the
	 * context. The chain can require what the app's own chain adds (`context`
	 * of the routes plugin).
	 *
	 * The hooks do not make a page send a request to the server on a
	 * navigation. A page without anything on the server at its own levels is
	 * shown without one, and the hooks do not run for it then.
	 */
	serverHooks?: PluginModule;
	/**
	 * Routes on the server: a module that exports a Bartok plugin or app,
	 * which the generated `pages` uses before the pages. An app's hooks only
	 * apply to its own routes. A plugin's hooks also apply to the pages, and to
	 * the routes that the app adds after `pages`, as Bartok's `use` does with
	 * any plugin.
	 */
	serverRoutes?: PluginModule;
	/**
	 * A function for each document that the server renders: a module that
	 * exports a `ServerRender`. It can return a component around the page,
	 * HTML for the document's head, and HTML to write before each part of a
	 * streamed page.
	 */
	serverRender?: PluginModule;
	/**
	 * Hooks for the browser: a module that exports a `ClientHooks`. The
	 * browser's generated routes export every plugin's hooks as `hooks`, and
	 * the browser entry gives them to `start()`.
	 */
	clientHooks?: PluginModule;
	/**
	 * Services for the server: a module that exports a
	 * `ServerServicesFactory`, a function that receives the request's
	 * context and returns an object with the plugin's services by their
	 * names. It is called once for a request, when the request's services
	 * are first read. Every load function and before-load function of the
	 * server has the services in its argument (`services`), a component
	 * has them from the renderer's `useServices()`, and the plugin's
	 * `serverRender` has them in its second argument.
	 */
	serverServices?: PluginModule;
	/**
	 * Services for the browser: a module that exports a
	 * `ClientServicesFactory`, a function that returns an object with the
	 * plugin's services by their names. It is called once, when the app
	 * starts in the browser. Every load function and before-load function
	 * of the browser has the services in its argument, a component has
	 * them from `useServices()`, and the plugin's `beforeStart` hook
	 * receives them.
	 *
	 * A service that both sides have under one name is in the argument of
	 * a `load` and of a `beforeLoad` too, which run on both sides.
	 */
	clientServices?: PluginModule;
}

/**
 * A module of a plugin that the generated routes import: an absolute file
 * path or a package specifier, with its default export, or an object that
 * names the export.
 *
 * With `options`, the export is a function. The generated file calls it once
 * with the options, when the file is loaded, and uses the return value in
 * place of the export. The options are written into the generated file as
 * JSON.
 */
export type PluginModule =
	| string
	| { module: string; export?: string; options?: unknown };

/**
 * The modules that the plugins have for the generated routes, in the order
 * of the plugins.
 */
export interface PluginModules {
	serverHooks: readonly ResolvedPluginModule[];
	serverRoutes: readonly ResolvedPluginModule[];
	serverRender: readonly ResolvedPluginModule[];
	clientHooks: readonly ResolvedPluginModule[];
	serverServices: readonly ResolvedPluginModule[];
	clientServices: readonly ResolvedPluginModule[];
}

/** A plugin's module, with the name of its export. */
export interface ResolvedPluginModule {
	module: string;
	export: string;
	/** The options, as the JSON that the generated file has. */
	options?: string;
}

const NO_MODULES: PluginModules = {
	serverHooks: [],
	serverRoutes: [],
	serverRender: [],
	clientHooks: [],
	serverServices: [],
	clientServices: [],
};
const MODULE_KINDS = [
	"serverHooks",
	"serverRoutes",
	"serverRender",
	"clientHooks",
	"serverServices",
	"clientServices",
] as const;
// Those of them that the browser has, which a single-page app can have.
const CLIENT_KINDS: readonly string[] = ["clientHooks", "clientServices"];

// The lines that import the plugins' modules of one kind into a generated
// file, and the names that the file has them by. One with options is a
// function, which is called here with them.
function importModules(
	modules: readonly ResolvedPluginModule[],
	prefix: string,
	specifier: (module: string) => string,
): { lines: string[]; names: string[] } {
	const lines: string[] = [];
	const made: string[] = [];
	const names = modules.map((given, index) => {
		const name = prefix + index;
		const imported = given.options === undefined ? name : name + "Of";
		lines.push(
			given.export === "default"
				? `import ${imported} from ${JSON.stringify(specifier(given.module))};`
				: `import { ${given.export} as ${imported} } from ${JSON.stringify(specifier(given.module))};`,
		);
		if (given.options !== undefined) {
			made.push(`const ${name} = ${imported}(${given.options});`);
		}

		return name;
	});

	return { lines: [...lines, ...made], names };
}

// The lines that import the types of the plugins' modules of one kind, for a
// generated file that names the types and does not run the modules, and
// the type of what each one's factory returns.
function importTypes(
	modules: readonly ResolvedPluginModule[],
	prefix: string,
	specifier: (module: string) => string,
): { lines: string[]; types: string[] } {
	const lines: string[] = [];
	const types = modules.map((given, index) => {
		const name = prefix + index;
		lines.push(
			given.export === "default"
				? `import type ${name} from ${JSON.stringify(specifier(given.module))};`
				: `import type { ${given.export} as ${name} } from ${JSON.stringify(specifier(given.module))};`,
		);
		// One with options is a function that returns the factory.
		return given.options === undefined
			? `ReturnType<typeof ${name}>`
			: `ReturnType<ReturnType<typeof ${name}>>`;
	});

	return { lines, types };
}

export interface RoutesOptions {
	/** The server's generated file, as a path from Vite's root. */
	file?: string;
	/** The browser's generated file, as a path from Vite's root. */
	clientFile?: string;
	/**
	 * The pages folder. `Levels` names each module in it by its path from the
	 * folder, without its extension.
	 */
	dir?: string;
	/**
	 * The folder whose modules, and those of the folders inside it, can have
	 * server forms (`serverForm()`). By default, the folder that contains the
	 * pages folder (`src`).
	 */
	source?: string;
	/** The specifier that the server's file imports the library from. */
	runtime?: string;
	/** The specifier that the browser's file imports the library from. */
	clientRuntime?: string;
	/**
	 * The browser entry, as a path from Vite's root. Every page has a script
	 * for it. `false` is for pages that only the server renders: their
	 * documents then get no assets, not even styles.
	 */
	clientEntry?: string | false;
	/**
	 * A chain that the app uses before the pages
	 * (`bartok().use(shared).use(pages)`), as the path of the module that
	 * exports it, from Vite's root, with its default export or the named
	 * export. The types of every level have what the chain adds to the context.
	 * The generated `pages` requires the chain: an app that uses the pages
	 * without the chain before them does not compile.
	 *
	 * Only the chain's type is imported, and the module must not import the
	 * generated routes. Without this option, the levels' types have nothing
	 * that the app's own hooks added.
	 */
	context?: string | { module: string; export?: string };
	/**
	 * The pages' localized addresses: the path of the module that exports
	 * them, from Vite's root, with its default export or the named export.
	 * The export is what `addresses()` of `bartokjs/localized-routes`
	 * returned.
	 *
	 * The generated `pages` then begins with `localizedPages()`, so the server
	 * responds at each page's addresses, and not at the page's own path. The
	 * browser's routes find a page at the same addresses.
	 *
	 * The browser imports the module, so the module must not import code of
	 * the server.
	 */
	addresses?: string | { module: string; export?: string };
	/**
	 * The options of `localizedRoutes()` for the pages' addresses: the path
	 * of the module that exports them, from Vite's root, with its default
	 * export or the named export. The export is an object with `use`, a chain
	 * for each address, or `language`, which chooses the language of a path
	 * that redirects to the visitor's language. Requires `addresses`.
	 *
	 * `use` is called with the page's address for the page and for its data,
	 * so both are behind the same chain. The options can require what the
	 * chain of `context` adds to the request context.
	 *
	 * Only the server imports the module, and the module must not import the
	 * generated routes.
	 */
	localized?: string | { module: string; export?: string };
	/**
	 * The function that chooses the visitor's language in the browser, such
	 * as one that reads the cookie of a language switcher: the path of the
	 * module that exports it, from Vite's root, with its default export or
	 * the named export. Requires `addresses`.
	 *
	 * The browser calls it when it finds a page at a path that has no
	 * language, such as a catch-all page of `byLanguage()` at a path under
	 * no language's prefix. It receives the page's languages. When it returns
	 * one of them, the page is shown in that language. When it returns
	 * `undefined`, `null`, or any other value, the first of
	 * `navigator.languages` that the page has decides. The `language` option
	 * of `localized` does the same on the server.
	 *
	 * The browser imports the module, so the module must not import code of
	 * the server.
	 */
	clientLanguage?: string | { module: string; export?: string };
	/**
	 * The app's services for the server: the path of the module that
	 * exports their factory, from Vite's root, with its default export or
	 * the named export. The factory is a function that receives the
	 * request's context and returns an object with the services by their
	 * names. It is called once for a request, when the request's services
	 * are first read.
	 *
	 * Every load function and before-load function of the server has the
	 * services in its argument (`services`), and a component has them from
	 * the renderer's `useServices()`. A service that `clientServices` has
	 * under the same name is in the argument of a `load` and of a
	 * `beforeLoad` too.
	 *
	 * The module must not import the generated routes. The plugins'
	 * services come before the app's, so a service of the app replaces a
	 * plugin's service of the same name.
	 */
	serverServices?: string | { module: string; export?: string };
	/**
	 * The app's services for the browser: the path of the module that
	 * exports their factory, from Vite's root, with its default export or
	 * the named export. The factory is a function that returns an object
	 * with the services by their names. It is called once, when the app
	 * starts in the browser.
	 *
	 * The browser imports the module, so the module must not import code of
	 * the server.
	 */
	clientServices?: string | { module: string; export?: string };
	/**
	 * The build ID, which tells the browser that the server's build is not
	 * the one that its document came from. The browser then navigates with a
	 * full page load. By default, the ID is the environment variable
	 * `BARTOK_PAGES_BUILD_ID`, or a generated one when that is not set.
	 * Servers that run side by side and are built separately from the same
	 * source should be given the same ID, such as the commit's hash. In
	 * development, the ID is always `"dev"`.
	 *
	 * The ID is in the server build and in the documents, and not in the
	 * client build, so a new ID does not rename the client build's files.
	 */
	buildId?: string;
	/**
	 * The server-only files of the app's source. The browser gets the export
	 * names of such a file, and none of its code. Every export is `undefined`
	 * there, except a mutation, a query, or a server form, which the browser
	 * uses and which works as in any module. So no browser build has the file's
	 * code or its imports, whatever imports the file.
	 *
	 * A file is server-only by its name, in the source folder (`source`). A
	 * file in a package never is. Pages and layouts are not either, since their
	 * exports declare what is server-only in them. `exclude` keeps a file as it
	 * is, `include` sets other names, and `false` disables the feature.
	 *
	 * @default a script with `.server.` in its name: `**\/*.server.*`
	 */
	serverOnly?: SideFiles | false;
	/**
	 * The client-only files, by the same rules. The server gets the export
	 * names of such a file, all of them `undefined`, and none of the file's
	 * code runs or is built there.
	 *
	 * @default a script with `.client.` in its name: `**\/*.client.*`
	 */
	clientOnly?: SideFiles | false;
	/**
	 * The pages to write as files when the app is built: their paths, a
	 * function that returns the paths from the app's pages, or
	 * `PrerenderOptions` with the paths, whether to write `404.html` and
	 * `_redirects`, and how to start the built server. The build starts the server, requests each
	 * page, and stops the server. By default, the server is started with `node`
	 * and the server build's entry, on a free port, which it gets as `PORT`.
	 */
	prerender?: PrerenderOptions["paths"] | PrerenderOptions;
	/**
	 * Writes a `_headers` file into the client build, with a rule that makes
	 * the files that Vite built immutable. Use it for a host that serves the
	 * client build's files itself and reads such a file, as Cloudflare does for
	 * a worker's static assets. The content of a `_headers` file in the app's
	 * `public` folder is kept, and the rule comes after it. On a server with a
	 * file system, `staticFiles()` of `@bartokjs/pages/static` sends the same
	 * `cache-control`.
	 *
	 * @default false
	 */
	headersFile?: boolean;
	/**
	 * Builds the app as a single-page app, without a server. Vite's own
	 * `index.html` is the document of every page, in the development server
	 * and in the build, and Vite builds the client alone (into `dist`, by
	 * default). `index.html` loads the browser entry, and has an element with
	 * the ID `root`. The plugin adds the head's end marker to it.
	 *
	 * Every page is client-rendered. The build fails for a page with another
	 * mode, for a level with a server-only export (`serverLoad`,
	 * `serverBeforeLoad`, `serverHooks`, `renderOptions`), and for a server
	 * form, a mutation, or a query under `source`. Does not support
	 * `prerender` or `clientEntry`.
	 *
	 * @default false
	 */
	spa?: boolean;
	/**
	 * Gives every page a single URL, without a slash at the end. `/about/`
	 * matches the page `/about` either way.
	 *
	 * With `"redirect"`, the server redirects a request for the page's document
	 * at `/about/` to `/about`, and a navigation in the browser to `/about/`
	 * goes to `/about`. With `"canonical"`, the document at `/about/` has
	 * `/about` as its canonical URL, in a `Link` header, and the browser does
	 * nothing. The server uses `trailingSlash()` of `bartokjs/trailing-slash`.
	 */
	trailingSlash?: TrailingSlash;
}

interface Resolved {
	/** Vite's root, as a path with forward slashes. */
	root: string;
	file: string;
	clientFile: string;
	dir: string;
	source: string;
	runtime: string;
	clientRuntime: string;
	clientEntry: string | false;
	context?: { module: string; export: string } | undefined;
	addresses?: { module: string; export: string } | undefined;
	localized?: { module: string; export: string } | undefined;
	clientLanguage?: { module: string; export: string } | undefined;
	serverServices?: { module: string; export: string } | undefined;
	clientServices?: { module: string; export: string } | undefined;
	/** Whether the app has no server: a load of both sides is the browser's. */
	spa?: boolean | undefined;
}

const PAGE_EXPORTS = [
	"default",
	"Boundary",
	"head",
	"boundaryHead",
	"common",
	"serverHooks",
	"serverLoad",
	"load",
	"clientLoad",
	"renderOptions",
];
const LAYOUT_EXPORTS = [
	...PAGE_EXPORTS,
	"serverBeforeLoad",
	"beforeLoad",
	"clientBeforeLoad",
];

/** The server-only exports of a level. The client build has none of them. */
export const SERVER_EXPORTS: readonly string[] = [
	"serverHooks",
	"serverBeforeLoad",
	"serverLoad",
	"renderOptions",
];

/**
 * The client-only exports of a level. The server build has none of them, and
 * nothing of what only they imported.
 */
export const CLIENT_EXPORTS: readonly string[] = [
	"clientLoad",
	"clientBeforeLoad",
];

/**
 * The exports that the server build does not have for a level whose pages are
 * all client-rendered.
 */
export const BROWSER_EXPORTS: readonly string[] = ["default", "Boundary"];

// A page or a layout that the plugins read the exports of in its source.
// Any other file is compiled by a plugin first, such as an MDX file.
const SCRIPT = /\.[cm]?[jt]sx?$/;

// Those of them that the server has to be asked for before the browser
// shows the page. How a page is rendered says nothing of its data.
const DATA_EXPORTS = ["serverHooks", "serverBeforeLoad", "serverLoad"];
// Those that can say `NO_MATCH`, on the server or in the browser: what the
// first of two pages at one path has to have one of.
const DECLINING_EXPORTS = [
	...DATA_EXPORTS,
	"beforeLoad",
	"load",
	"clientBeforeLoad",
	"clientLoad",
];
// The exports of a level that the generated routes are written by: the
// chains, the types, and when the browser requests a page's data. Every
// other one is read from the module when a page is rendered.
const WRITTEN_EXPORTS = [
	...DATA_EXPORTS,
	"load",
	"clientLoad",
	"beforeLoad",
	"clientBeforeLoad",
	"common",
];
// The exports whose types the generated routes read from a page's module.
const TYPED_EXPORTS = ["serverLoad", "load", "clientLoad", "common"];

// What somebody may write out of habit, and what was meant.
const HINTS: Record<string, string> = {
	loader: "serverLoad",
	clientLoader: "clientLoad",
	clientBeforeLoader: "clientBeforeLoad",
	beforeLoader: "beforeLoad",
	hooks: "serverHooks",
	ErrorBoundary: "Boundary",
	renderOption: "renderOptions",
	Head: "head",
	meta: "head",
	metadata: "head",
};

// The input of a build, as either of its two names in Vite's config has it.
function inputOf(build: BuildEnvironmentOptions | undefined): unknown {
	return (
		build?.rolldownOptions?.input ??
		// An app's config may still have the older name.
		// oxlint-disable-next-line typescript/no-deprecated
		build?.rollupOptions?.input
	);
}

/**
 * Collects the pages that the plugins provide, and generates two files from
 * them.
 *
 * - The server's routes, in a file that TypeScript reads too. The types of what
 *   pages and layouts receive come from it.
 * - The browser's routes: the functions that import each page and its layouts,
 *   whether a page needs a request to the server, and the function that finds
 *   the page for a path.
 *
 * A plugin also provides the renderer (`api.bartokPages.renderer`), and both
 * files import it: the server's file for each page, and the browser's file
 * once.
 *
 * `routes()` also removes the server-only exports from the pages and the
 * layouts in the client build, sets the build ID
 * (`import.meta.env.BARTOK_PAGES_BUILD_ID`), and includes the plugin that
 * resolves the `?assets` imports. The server's file has such an import for the
 * browser entry and for every level.
 */
export function routes(options: RoutesOptions = {}): Plugin[] {
	const spa = options.spa === true;
	if (spa && options.prerender !== undefined) {
		throw new Error(
			"`spa` does not support `prerender`. Prerendering requests each page from the built server, and a single-page app has no server",
		);
	}
	if (spa && options.clientEntry !== undefined) {
		throw new Error(
			"`spa` does not support `clientEntry`. The browser entry is the script that `index.html` loads",
		);
	}

	if (spa && options.localized !== undefined) {
		throw new Error(
			"`spa` does not support `localized`. Its options are for the server's routes, and a single-page app has no server",
		);
	}
	if (spa && options.serverServices !== undefined) {
		throw new Error(
			"`spa` does not support `serverServices`. A single-page app has no server: name the services' factory in `clientServices`",
		);
	}
	if (options.localized !== undefined && options.addresses === undefined) {
		throw new Error(
			"`localized` requires `addresses`. Its module has the options of `localizedRoutes()` for the pages' addresses",
		);
	}
	if (options.clientLanguage !== undefined && options.addresses === undefined) {
		throw new Error(
			"`clientLanguage` requires `addresses`. Its function chooses the language of a page with localized addresses",
		);
	}

	const resolved: Resolved = {
		// Known when Vite's config is.
		root: "",
		file: options.file ?? "src/routes.gen.ts",
		clientFile: options.clientFile ?? "src/routes.client.gen.ts",
		dir: options.dir ?? "src/routes",
		source: options.source ?? posix.dirname(options.dir ?? "src/routes"),
		runtime: options.runtime ?? "@bartokjs/pages",
		clientRuntime: options.clientRuntime ?? "@bartokjs/pages/client",
		// Without a server, no document imports what a level needs: Vite
		// writes the entry's into `index.html`, and a level's come with its
		// module.
		clientEntry: spa ? false : (options.clientEntry ?? "src/entry.client.tsx"),
		context:
			options.context === undefined
				? undefined
				: typeof options.context === "string"
					? { module: options.context, export: "default" }
					: {
							module: options.context.module,
							export: options.context.export ?? "default",
						},
		addresses:
			options.addresses === undefined
				? undefined
				: typeof options.addresses === "string"
					? { module: options.addresses, export: "default" }
					: {
							module: options.addresses.module,
							export: options.addresses.export ?? "default",
						},
		localized:
			options.localized === undefined
				? undefined
				: typeof options.localized === "string"
					? { module: options.localized, export: "default" }
					: {
							module: options.localized.module,
							export: options.localized.export ?? "default",
						},
		clientLanguage:
			options.clientLanguage === undefined
				? undefined
				: typeof options.clientLanguage === "string"
					? { module: options.clientLanguage, export: "default" }
					: {
							module: options.clientLanguage.module,
							export: options.clientLanguage.export ?? "default",
						},
		spa,
		serverServices:
			options.serverServices === undefined
				? undefined
				: typeof options.serverServices === "string"
					? { module: options.serverServices, export: "default" }
					: {
							module: options.serverServices.module,
							export: options.serverServices.export ?? "default",
						},
		clientServices:
			options.clientServices === undefined
				? undefined
				: typeof options.clientServices === "string"
					? { module: options.clientServices, export: "default" }
					: {
							module: options.clientServices.module,
							export: options.clientServices.export ?? "default",
						},
	};

	let config: ResolvedConfig;
	let apis: { name: string; api: PagesApi }[] = [];
	// What the plugins have for the generated routes beside pages.
	let pluginModules = NO_MODULES;
	let timer: ReturnType<typeof setTimeout> | undefined;
	// The files of the pages and the layouts, as Vite names them.
	let modules = new Set<string>();
	// Those of them of which the browser renders every page.
	let browsers = new Set<string>();
	let devServer: ViteDevServer | undefined;
	let command: "build" | "serve" = "serve";
	let scanner: ServerFormScanner;
	// The modules whose server forms were made names for the browser, as
	// Vite names them: what made the forms is taken out of these.
	const stubbed = new Set<string>();
	// The pages as they were collected last, and the path that the
	// mutations and the queries of each module with any are under: what
	// the browser's half of one is written with.
	let current: readonly ResolvedRoute[] = [];
	// The files that are no pages of the app (`"none"`), and the exports of
	// the modules as they were read then.
	let leftOut: readonly Route[] = [];
	let exportsOfCurrent: (module: string) => ReadonlySet<string> = () =>
		new Set();
	let prefixes = new Map<string, string>();
	// In a build, once the client is built: the server's routes with the
	// server functions that the client build names, and no others.
	let built: string | undefined;
	// Whether a file is one side's alone, by its name. Known when Vite's
	// root is.
	let serverOnly: (file: string) => boolean = () => false;
	let clientOnly: (file: string) => boolean = () => false;

	// A file is replaced whole. Two servers can write one file at a time,
	// such as the one that Vite starts for a changed config and the one that
	// it is closing: written in place, the shorter of two files that were
	// written together would end with the longer one's last lines.
	async function write(name: string, code: string): Promise<void> {
		const file = join(config.root, name);
		const current = await readFile(file, "utf8").catch(() => undefined);
		if (current === code) return;

		const folder = dirname(file);
		await mkdir(folder, { recursive: true });
		const draft = join(folder, `.${basename(file)}.${randomUUID()}.tmp`);
		await writeFile(draft, code);
		try {
			await rename(draft, file);
		} catch {
			// Windows does not replace a file that another program has open.
			await writeFile(file, code);
			await rm(draft, { force: true });
		}
	}

	// The exports of a level that is no script, as the plugin for its format
	// reports them from the file's text. Without such a plugin, the component
	// alone.
	async function reported(
		module: string,
	): Promise<{ names: Set<string>; plugin?: string }> {
		let source: string | undefined;
		for (const { name, api } of apis) {
			if (!api.levelExports) continue;
			source ??= await readFile(join(config.root, module), "utf8");
			const names = await api.levelExports(module, source);
			if (names === undefined) continue;
			return {
				names: new Set([
					"default",
					...[...names].filter((name) => LAYOUT_EXPORTS.includes(name)),
				]),
				plugin: name,
			};
		}

		return { names: new Set(["default"]) };
	}

	// One update at a time, and another after it when the pages changed
	// meanwhile: two that ran together would write in the order in which
	// they ended, which may leave the routes of the earlier one.
	let updating: Promise<void> | undefined;
	let asked = false;
	// Vite closed the server, for a changed config: the server that it
	// started in its place writes the routes from here on.
	let closed = false;
	function refresh(): Promise<void> {
		if (updating) {
			asked = true;
			return updating;
		}

		updating = (async () => {
			try {
				for (;;) {
					asked = false;
					try {
						await update();
					} catch (error) {
						if (!asked) throw error;
					}

					if (!asked || closed) return;
				}
			} finally {
				updating = undefined;
			}
		})();
		return updating;
	}

	async function update(): Promise<void> {
		const renderers = new Map<string, Renderer>();
		for (const { name, api } of apis) {
			const given = api.renderer;
			if (!given) continue;
			if (renderers.has(given.name)) {
				throw new Error(
					`${name} provides a renderer named "${given.name}", and so does another plugin`,
				);
			}

			const preamble =
				typeof given.preamble === "function"
					? given.preamble(config)
					: given.preamble;
			renderers.set(given.name, {
				name: given.name,
				server: given.server,
				browser: given.browser,
				...(preamble !== undefined && { preamble }),
			});
		}

		const given: Record<(typeof MODULE_KINDS)[number], ResolvedPluginModule[]> =
			{
				serverHooks: [],
				serverRoutes: [],
				serverRender: [],
				clientHooks: [],
				serverServices: [],
				clientServices: [],
			};
		for (const { name, api } of apis) {
			for (const kind of MODULE_KINDS) {
				const module = api[kind];
				if (module === undefined) continue;
				if (spa && !CLIENT_KINDS.includes(kind)) {
					throw new Error(
						`${name} has \`${kind}\`, which \`spa\` does not support: a single-page app has no server`,
					);
				}

				const { options = undefined, ...rest } =
					typeof module === "string" ? { module } : module;
				const json =
					options === undefined ? undefined : JSON.stringify(options);
				if (options !== undefined && json === undefined) {
					throw new Error(
						`${name}: the options of \`${kind}\` must be a value that JSON can represent, because they are written into the generated routes`,
					);
				}

				given[kind].push({
					module: rest.module,
					export: rest.export ?? "default",
					...(json !== undefined && { options: json }),
				});
			}
		}
		// The app's own services, after the plugins': a service of the app
		// replaces a plugin's of the same name.
		for (const kind of ["serverServices", "clientServices"] as const) {
			const own = resolved[kind];
			if (own) {
				given[kind].push({
					module: posix.join(resolved.root, own.module),
					export: own.export,
				});
			}
		}

		const collected: ResolvedRoute[] = [];
		const out: Route[] = [];
		for (const { name, api } of apis) {
			for (const route of (await api.routes?.(config)) ?? []) {
				checkMode(route);
				const { mode, ...page } = route;
				if (mode === "none") {
					out.push(route);
					continue;
				}

				if (spa && (mode === "hydrate" || route.data !== undefined)) {
					throw new Error(
						`${route.page}: \`spa\` requires every page to be client-rendered, without data in its document. Remove the page's mode, or set it to "client"`,
					);
				}

				collected.push({
					...page,
					...(spa
						? { mode: "client" as const }
						: mode !== undefined && { mode }),
					layouts: route.layouts ?? [],
					renderer: rendererOf(route, renderers),
					plugin: name,
				});
			}
		}

		// Each module is read once, for both files. A file that is no script
		// is read here, before either is generated: the routes are generated
		// before a plugin has compiled it, so the plugin for its format is
		// asked what it will export. What it exports once it is compiled is
		// held to that, below.
		const read = new Map<string, ReadonlySet<string>>();
		for (const module of new Set(
			collected.flatMap((route) => [...route.layouts, route.page]),
		)) {
			if (!SCRIPT.test(module)) {
				read.set(module, (await reported(module)).names);
			}
		}

		const exportsOfModule = (module: string) => {
			let names = read.get(module);
			if (!names) {
				names = SCRIPT.test(module)
					? exportsOf(readFileSync(join(config.root, module), "utf8"), module)
					: new Set(["default"]);
				read.set(module, names);
			}

			return names;
		};

		// Both are made before either is written: a page that is refused
		// leaves the two files of before.
		const scanned = scanner.scan();
		if (spa) withoutServer(collected, exportsOfModule, scanned);
		const server = generateRoutes(
			collected,
			exportsOfModule,
			resolved,
			scanned,
			out,
			given,
		);
		const client = generateClientRoutes(
			collected,
			exportsOfModule,
			resolved,
			given,
		);

		// Before the files are written: a server that sees its routes
		// change imports the levels again.
		const absolute = (module: string) =>
			normalizePath(join(config.root, module));

		// The path of a mutation or a query is written into the browser's
		// copy of its module, and where that has a parameter, the pages
		// that the function is behind. Where the pages changed so that one
		// of the two is another, the copy is made again.
		const places = new Map<string, string>();
		for (const { file, kind } of scanned) {
			if (kind !== "form" && !places.has(file)) {
				const { prefix, under } = placeOfCall(
					file,
					collected,
					resolved.dir,
					out,
				);
				places.set(file, prefix + " " + String(under));
			}
		}

		if (devServer) {
			const { moduleGraph } = devServer.environments.client;
			for (const [file, place] of places) {
				const was = prefixes.get(file);
				if (was === undefined || was === place) continue;
				for (const module of moduleGraph.getModulesByFile(absolute(file)) ??
					[]) {
					moduleGraph.invalidateModule(module);
				}
			}
		}

		current = collected;
		pluginModules = given;
		leftOut = out;
		exportsOfCurrent = exportsOfModule;
		prefixes = places;
		const rendered = new Set(
			collected
				.filter((route) => route.mode !== "client")
				.flatMap((route) => [...route.layouts, route.page])
				.map(absolute),
		);
		const next = new Set(
			collected
				.flatMap((route) => [...route.layouts, route.page])
				.map(absolute)
				.filter((file) => !rendered.has(file)),
		);
		const before = browsers;
		browsers = next;
		if (devServer) {
			// A layout that has a page for the server to render now, or none
			// any more: the server's copy of it is made again.
			for (const file of new Set([...before, ...next])) {
				if (before.has(file) === next.has(file)) continue;
				for (const environment of Object.values(devServer.environments)) {
					if (environment.name === "client") continue;
					for (const module of environment.moduleGraph.getModulesByFile(file) ??
						[]) {
						environment.moduleGraph.invalidateModule(module);
					}
				}
			}
		}

		await write(resolved.file, server);
		await write(resolved.clientFile, client);

		modules = new Set(
			collected
				.flatMap((route) => [...route.layouts, route.page])
				.map((module) => normalizePath(join(config.root, module))),
		);

		for (const { api } of apis) await api.routesResolved?.(collected);
	}

	const collector: Plugin = {
		name: "bartok-pages:routes",

		api: {
			bartokPagesBuild: {
				// The client build names a server function by its ID, where
				// the browser's code uses it. What nothing there uses was
				// taken out of the bundle with its ID. The browser's code of an
				// earlier build may use one that is to be kept.
				clientBuilt(chunks) {
					const uses = (made: ScannedForm) => isUsedIn(chunks, made);
					const named = scanner
						.scan()
						.filter((made) => made.keepUntil !== undefined || uses(made));
					for (const made of named) {
						const { gone } = placeOfCall(
							made.file,
							current,
							resolved.dir,
							leftOut,
						);
						if (gone === undefined) continue;
						const what =
							made.kind === "form"
								? "a server form"
								: made.kind === "query"
									? "a query"
									: "a mutation";
						throw new Error(
							`${made.file}: \`${made.name}\` is ${what} that ${uses(made) ? "the client build uses" : "`keepUntil` keeps"}, but it has no route: ` +
								(gone === made.file
									? `the mode of ${gone} is "none"`
									: `every page under ${gone} has the mode "none"`) +
								`. A server function runs behind its page, or behind the layouts above its module, so it needs a page there. Move the function, or remove ${uses(made) ? "the code that uses it from the pages of this build" : "its `keepUntil`"}`,
						);
					}

					built = generateRoutes(
						current,
						exportsOfCurrent,
						resolved,
						named,
						leftOut,
						pluginModules,
					);
				},
			} satisfies BuildApi,
		},

		// Once for a build and for a start of the development server, where
		// the config may be read once for each environment. A warning, and not
		// an error: what was built yesterday is built today.
		buildStart() {
			if (this.environment.name !== "client") return;
			for (const made of scanner.scan()) {
				if (!isPastKeeping(made)) continue;
				config.logger.warn(
					`warning: ${made.file}: \`${made.name}\` was to be kept until ${made.keepUntil}. Delete it if no open tab uses it any more, or set a later date`,
				);
			}
		},

		// The server's build, after the client's. The file itself has every
		// server function of the source, in a build as in development.
		load(id) {
			if (built === undefined || this.environment.name === "client") return;
			if (fileOf(id) !== posix.join(resolved.root, resolved.file)) return;
			return built;
		},

		config(given, env) {
			command = env.command;
			// What an app with pages would write every time, where it wrote
			// nothing of it: what its own config says stands.
			const client = given.environments?.client?.build;
			const server = given.environments?.ssr?.build;
			const entry = resolved.clientEntry;
			const anywhere = given.build?.outDir !== undefined;
			const define = {
				// Whether the browser is told what was thrown on the server
				// (`thrown.ts`): in the development server alone.
				"import.meta.env.BARTOK_PAGES_DEV": JSON.stringify(
					env.command === "serve" && !env.isPreview,
				),
				// For the server's documents and for the browser's navigation.
				"import.meta.env.BARTOK_PAGES_TRAILING_SLASH": JSON.stringify(
					options.trailingSlash ?? null,
				),
			};
			if (spa) {
				// Vite's own: `index.html` for every path, and a build of it
				// alone, where Vite builds one.
				return {
					...(given.appType === undefined && { appType: "spa" as const }),
					...(given.build?.assetsDir === undefined && {
						build: { assetsDir: "_app/assets" },
					}),
					define,
				};
			}

			return {
				// `vite build` builds the client and the server, as with
				// `--app`, which sets no more than this. Not `vite build
				// --ssr`, which is the server alone.
				...(env.command === "build" && !env.isSsrBuild && { builder: {} }),
				// The app answers every request, and Vite serves no
				// `index.html`.
				...(given.appType === undefined && { appType: "custom" as const }),
				// What Vite builds for the browser is beside the app's other
				// addresses of its own (`/_app/data`, `/_app/fn`), and not in a
				// folder that a page may want the name of. For both builds:
				// the server's says where a file of the client's is.
				...(given.build?.assetsDir === undefined && {
					build: { assetsDir: "_app/assets" },
				}),
				environments: {
					client: {
						build: {
							...(client?.outDir === undefined &&
								!anywhere && { outDir: "dist/client" }),
							// The browser's entry is what the client's build is of.
							...(entry !== false &&
								inputOf(client) === undefined &&
								inputOf(given.build) === undefined && {
									rolldownOptions: {
										input: {
											[posix.basename(entry, posix.extname(entry))]:
												`/${entry}`,
										},
									},
								}),
						},
					},
					ssr: {
						build: {
							...(server?.outDir === undefined &&
								!anywhere && { outDir: "dist/server" }),
							// The `public` folder is the browser's: the client's
							// build has it, and the server's needs no copy.
							...(server?.copyPublicDir === undefined &&
								given.build?.copyPublicDir === undefined && {
									copyPublicDir: false,
								}),
						},
					},
				},
				// A part of what Vite builds for the server, and not left for
				// Node to import: the build is named in it, below.
				ssr: { noExternal: ["@bartokjs/pages"] },
				define,
			};
		},

		// The document of every page, where there is no server to write one:
		// what is before the mark is the head's to change.
		transformIndexHtml: {
			order: "pre",
			handler(html) {
				if (!spa) return;
				if (!/\bid\s*=\s*["']?root\b/.test(html)) {
					config.logger.warn(
						"warning: index.html has no element with the ID `root`. The browser entry renders the pages into it",
					);
				}
				if (html.includes(HEAD_END_NAME)) return;
				return [
					{
						tag: "meta",
						attrs: { name: HEAD_END_NAME, content: "" },
						injectTo: "head",
					},
				];
			},
		},

		// What an app's own code asks Vite about and Vite does not say: whether
		// this is the development server or a build (`DEV` follows the mode,
		// not the command), and which environment the module is in (`SSR` says
		// only that it is not the browser's). The names and the values are
		// vavite's, which may say them beside this.
		//
		// And the build, for the server alone: the browser is told it by the
		// document, so that the names of its files do not follow it.
		configEnvironment(name) {
			return {
				define: {
					"import.meta.env.COMMAND": JSON.stringify(command),
					"import.meta.env.ENVIRONMENT": JSON.stringify(name),
					...(name !== "client" && {
						"import.meta.env.BARTOK_PAGES_BUILD_ID": JSON.stringify(
							command === "build" ? (options.buildId ?? madeUpId()) : "dev",
						),
					}),
				},
			};
		},

		async configResolved(resolvedConfig) {
			config = resolvedConfig;
			resolved.root = normalizePath(config.root);
			scanner = serverFormScanner(
				resolved.root,
				resolved.source,
				resolved.runtime,
			);
			const source = posix.join(resolved.root, resolved.source);
			serverOnly = sideFilter(
				options.serverOnly,
				"**/*.server.*",
				resolved.root,
				source,
			);
			clientOnly = sideFilter(
				options.clientOnly,
				"**/*.client.*",
				resolved.root,
				source,
			);
			apis = [];
			for (const plugin of config.plugins) {
				const api = (plugin.api as { bartokPages?: PagesApi } | undefined)
					?.bartokPages;
				if (api) apis.push({ name: plugin.name, api });
			}

			try {
				await refresh();
			} catch (error) {
				// A server that is being worked on starts all the same, with the
				// routes of before.
				if (config.command === "build") throw error;
				config.logger.error(String(error));
			}
		},

		configureServer(server) {
			devServer = server;
			const changed = () => {
				clearTimeout(timer);
				if (closed) return;
				timer = setTimeout(() => {
					refresh().catch((error: unknown) => {
						config.logger.error(String(error), { timestamp: true });
					});
				}, 100);
			};

			for (const { api } of apis) api.watch?.(changed, server);

			// A module that has other server forms than it had: the written
			// routes name each of them.
			server.watcher.on("all", (_event, path) => {
				const file = normalizePath(path);
				if (!file.startsWith(resolved.root + "/")) return;
				if (scanner.stale(file.slice(resolved.root.length + 1))) changed();
			});
		},

		// In development this is the server closing, which Vite does to
		// start another for a changed config. A build calls it too.
		closeBundle() {
			if (config.command !== "serve") return;
			closed = true;
			clearTimeout(timer);
		},
	};

	// A module without a query, or with those that only say which version
	// of it is asked for.
	const fileOf = (id: string): string | undefined => {
		const mark = id.indexOf("?");
		if (mark < 0) return id;
		return /^\?(?:[vt]=[^&]*&?)*$/.test(id.slice(mark))
			? id.slice(0, mark)
			: undefined;
	};

	const prerendered =
		options.prerender === undefined
			? undefined
			: typeof options.prerender !== "function" && "paths" in options.prerender
				? options.prerender
				: { paths: options.prerender };

	return [
		collector,
		...(prerendered ? [prerender(prerendered)] : []),
		...(options.headersFile ? [headersFile()] : []),
		...(resolved.clientEntry === false
			? []
			: [
					assets({
						clientEntry: resolved.clientEntry,
						runtime: resolved.runtime,
					}),
				]),
		{
			// A page or a layout that is no script, once a plugin has compiled
			// it: the generated routes were written by what a plugin reported
			// of its exports, or for its component alone. An export that they
			// are written by and that is not as reported would be left out
			// without a word, or be imported where there is none.
			name: "bartok-pages:compiled-levels",
			enforce: "post",
			async transform(code, id) {
				const file = fileOf(id);
				if (file === undefined || !modules.has(file) || SCRIPT.test(file)) {
					return;
				}

				const fromRoot = file.slice(resolved.root.length + 1);
				const kind = /\.page\.[^./]+$/.test(file) ? "page" : "layout";
				const extension = posix.extname(file);
				let names: Set<string>;
				try {
					names = exportsOf(code, file, "jsx");
				} catch (error) {
					// Before the plugins after this one fail on it, with what
					// the parser said alone.
					this.error(
						`${fromRoot} was not compiled to JavaScript: ${String(error instanceof Error ? error.message : error).replace(file + ": ", "")}. A ${kind} that is not a .js, .jsx, .ts, or .tsx file requires a plugin that compiles it: add the plugin for ${extension} files to the Vite config`,
					);
				}

				if (!names.has("default")) {
					this.error(
						`${fromRoot} has no default export after it was compiled. A ${kind} must have its component as its default export`,
					);
				}

				// Asked again, and not what the routes were generated with:
				// in development a file is compiled again before the routes
				// are, and the two would differ for that long.
				const said = await reported(fromRoot);
				for (const name of WRITTEN_EXPORTS) {
					if (names.has(name) === said.names.has(name)) continue;
					this.error(
						said.plugin === undefined
							? `${fromRoot} exports \`${name}\`, but no plugin reported the file's exports, so the generated routes only have its component. A ${kind} that is not a .js, .jsx, .ts, or .tsx file requires a plugin with \`api.bartokPages.levelExports\` for this export: the plugin for ${extension} files, or one of the app's own. Without one, rename the file so that it is not a ${kind}, and export \`${name}\` from a ${kind} file that also exports the component, as in \`export { default } from "./content${extension}";\``
							: names.has(name)
								? `${fromRoot} exports \`${name}\` after it was compiled, but the \`levelExports\` of the plugin "${said.plugin}" did not return it for the file. \`levelExports\` must return every export of a ${kind} that the compiled module has`
								: `${fromRoot} has no export \`${name}\` after it was compiled, but the \`levelExports\` of the plugin "${said.plugin}" returned it for the file. \`levelExports\` must only return the exports that the compiled module has`,
					);
				}
			},
		},
		{
			...removeExports({
				include: (file) => modules.has(file),
				remove: SERVER_EXPORTS,
			}),
			name: "bartok-pages:server-exports",
			applyToEnvironment: (environment) => environment.name === "client",
		},
		{
			...removeExports({
				include: (file) => modules.has(file),
				remove: CLIENT_EXPORTS,
			}),
			name: "bartok-pages:client-exports",
			applyToEnvironment: (environment) => environment.name !== "client",
		},
		{
			// A file that is one side's alone, by its name, where the other
			// side asks for it: the names that it exports, and nothing of it.
			// Before the plugin of the server forms, which then finds none to
			// make names of: a mutation or a query of a file of the server's
			// is written here as what asks the server.
			name: "bartok-pages:sides",
			enforce: "post",
			transform(code, id) {
				const file = fileOf(id);
				// A page or a layout says what is whose by its exports.
				if (file === undefined || modules.has(file)) return;

				const browser = this.environment.name === "client";
				if (!(browser ? serverOnly(file) : clientOnly(file))) return;

				const fromRoot = file.slice(resolved.root.length + 1);
				return {
					code: browser
						? serverOnlyForBrowser(
								code,
								file,
								fromRoot,
								resolved.runtime,
								"jsx",
								() => ({
									runtime: resolved.clientRuntime,
									...placeOfCall(fromRoot, current, resolved.dir, leftOut),
								}),
							)
						: namesAlone(
								exportedNames(code, file, "jsx").map((name) => name.exported),
								`${fromRoot} is the browser's alone, as its name says: the server has its names and nothing of it.`,
							),
					// Nothing of the file is left to point at.
					map: { mappings: "" },
				};
			},
		},
		{
			// A module with server forms, mutations or queries. For the server
			// each is given its name. For the browser a form is its name alone
			// and the others are what asks the server, and what made them is
			// put where the plugin after this one takes it away.
			name: "bartok-pages:server-forms",
			enforce: "post",
			transform(code, id) {
				const file = fileOf(id);
				if (file === undefined || !file.startsWith(resolved.root + "/")) {
					return;
				}

				const fromRoot = file.slice(resolved.root.length + 1);
				if (this.environment.name !== "client") {
					const named = nameServerForms(
						code,
						file,
						fromRoot,
						resolved.runtime,
						"jsx",
					);
					// The written routes have the server forms of `source` alone.
					if (named && !fromRoot.startsWith(resolved.source + "/")) {
						this.warn(
							`${fromRoot} has a server function (a form, a mutation, or a query) and is outside ${resolved.source}, so the generated routes do not include it. Server functions are only found under \`source\` of routes(): move the file, or change \`source\`.`,
						);
					}

					return named;
				}

				const made = stubServerForms(
					code,
					file,
					fromRoot,
					resolved.runtime,
					"jsx",
					{
						runtime: resolved.clientRuntime,
						...placeOfCall(fromRoot, current, resolved.dir, leftOut),
					},
				);
				if (made) stubbed.add(file);
				return made;
			},
		},
		{
			// A level that the server never renders has no components there,
			// and nothing of what only they used. After the server forms were
			// named, which are exported by then: a form that only a
			// component uses stays.
			name: "bartok-pages:browser-exports",
			enforce: "post",
			applyToEnvironment: (environment) => environment.name !== "client",
			transform(code, id) {
				const file = fileOf(id);
				if (file === undefined || !browsers.has(file)) return;

				const removed = removeExportsFrom(
					code,
					file,
					{ remove: BROWSER_EXPORTS },
					"jsx",
				);
				// That the level has a boundary is still read, for the head
				// of a page that failed.
				if (!removed || !exportsOf(code, file, "jsx").has("Boundary")) {
					return removed;
				}

				return {
					code: removed.code + "\nexport const Boundary = null;\n",
					map: removed.map,
				};
			},
		},
		{
			...removeExports({
				include: (file) => stubbed.has(file),
				remove: [GONE_EXPORT],
			}),
			name: "bartok-pages:server-forms-gone",
			applyToEnvironment: (environment) => environment.name === "client",
		},
		{
			// In development, what brings an edited export of a level that is
			// no component to the page that is shown: see `../hot.ts`.
			name: "bartok-pages:hot",
			apply: "serve",
			enforce: "post",
			applyToEnvironment: (environment) => environment.name === "client",
			transform(code, id) {
				if (!modules.has(id)) return;
				return {
					code: code + hotCode(posix.relative(resolved.root, id), id),
					// Nothing before it has moved.
					map: null,
				};
			},
		},
		{
			// In development, tells the browser that a module which the
			// server runs was edited, so that the page which is shown requests
			// its data again. The edit may be in a load function, whose module
			// the browser has without it, or in a module that no module of
			// the browser imports. See `../hot.ts`.
			name: "bartok-pages:hot-server",
			apply: "serve",
			applyToEnvironment: (environment) => environment.name !== "client",
			hotUpdate({ modules, timestamp, server }) {
				if (modules.length === 0) return;

				// Vite invalidates the modules after every plugin has heard of
				// the edit. A request that came before that would be answered
				// by the modules of before, so the browser is told once they
				// are invalidated, or after a second all the same: another
				// plugin may have taken them out of the update.
				let tries = 0;
				const tell = () => {
					if (
						tries++ < 200 &&
						!modules.every((module) => module.lastHMRTimestamp >= timestamp)
					) {
						setTimeout(tell, 5);
						return;
					}

					server.environments.client.hot.send({
						type: "custom",
						event: HOT_SERVER_EVENT,
						data: { at: timestamp },
					});
				};
				setTimeout(tell, 0);
			},
		},
	];
}

// Refuses a mode that there is none of.
function checkMode(route: Route): void {
	const mode: string | undefined = route.mode;
	if (
		mode !== undefined &&
		mode !== "hydrate" &&
		mode !== "client" &&
		mode !== "none"
	) {
		throw new Error(
			`${route.page}: ` +
				(mode === "server"
					? `the mode "server" is not implemented yet`
					: `invalid mode "${mode}"`) +
				`. A page's mode must be "hydrate", "client", or "none"`,
		);
	}

	if (route.data !== undefined && mode !== "client") {
		throw new Error(
			`${route.page}: \`data\` only applies to a page whose mode is "client": it sets whether the document includes the page's data`,
		);
	}
}

// What to write in the place of an export of the server, in an app
// that has none.
const IN_THE_BROWSER: Record<string, string> = {
	serverLoad: "Load the level's data in `clientLoad` instead",
	serverBeforeLoad: "Use `clientBeforeLoad` instead",
	serverHooks: "Guard the pages with `clientBeforeLoad` instead",
	renderOptions: "Remove it: no page is rendered on a server",
};

// Refuses what an app without a server has nothing to run: an export of
// the server in a level, and a function of the server anywhere in the
// source.
function withoutServer(
	routes: readonly ResolvedRoute[],
	exportsOfModule: (module: string) => ReadonlySet<string>,
	scanned: readonly ScannedForm[],
): void {
	for (const module of new Set(
		routes.flatMap((route) => [...route.layouts, route.page]),
	)) {
		const names = exportsOfModule(module);
		for (const name of SERVER_EXPORTS) {
			if (!names.has(name)) continue;
			throw new Error(
				`${module} exports \`${name}\`, which \`spa\` does not support: a single-page app has no server. ${IN_THE_BROWSER[name]}`,
			);
		}
	}

	const [first] = scanned;
	if (first) {
		const what =
			first.kind === "form"
				? "a server form"
				: first.kind === "query"
					? "a query"
					: "a mutation";
		throw new Error(
			`${first.file}: \`${first.name}\` is ${what}, which \`spa\` does not support: a single-page app has no server`,
		);
	}
}

// What renders a page: the one it names, or the only one there is.
function rendererOf(
	route: Route,
	renderers: ReadonlyMap<string, Renderer>,
): Renderer {
	const names = [...renderers.keys()].map((name) => `"${name}"`).join(", ");

	if (route.renderer !== undefined) {
		const named = renderers.get(route.renderer);
		if (named) return named;
		throw new Error(
			`${route.page}: unknown renderer "${route.renderer}"` +
				(names ? `. Available: ${names}` : ""),
		);
	}

	if (renderers.size === 1) return renderers.values().next().value!;
	throw new Error(
		renderers.size === 0
			? `${route.page}: no renderer was found. A UI library's plugin provides one (\`api.bartokPages.renderer\`)`
			: `${route.page}: there is more than one renderer (${names}), so each page must name its renderer`,
	);
}

// What a written file imports a renderer's module by: a file by its path
// from the written file, and a package as it is.
function rendererSpecifier(module: string, root: string, from: string): string {
	if (!isAbsolute(module)) return module;
	const path = posix.relative(
		posix.dirname(posix.join(root, from)),
		normalizePath(module),
	);
	return path.startsWith(".") ? path : "./" + path;
}

// One for a process and for what it starts: Vite may read its config once
// for each environment that it builds, and there may be more than one of a
// server.
function madeUpId(): string {
	// Not `??=`: a variable that is set to nothing is as good as not set.
	return (process.env.BARTOK_PAGES_BUILD_ID ||= randomUUID().slice(0, 8));
}

/**
 * Returns the names that a module exports as values. Type exports are left out.
 *
 * A plugin's `levelExports` can return what this returns for the output of
 * its format's compiler, or for the script block of a component's file.
 *
 * @param code The code of a module, as JavaScript or TypeScript.
 * @param file The name of the file, for error messages, and for the code's
 *   language when `lang` is not given.
 * @param lang The language of the code, when the file's name does not say it:
 *   what a plugin compiled is JavaScript, whatever the file is.
 * @throws When the code has a syntax error, an `export *`, or an export that
 *   is a destructuring pattern.
 */
export function exportsOf(
	code: string,
	file: string,
	lang?: "js" | "jsx" | "ts" | "tsx",
): Set<string> {
	const parsed = parseSync(file, code, {
		sourceType: "module",
		...(lang !== undefined && { lang }),
	});
	if (parsed.errors.length > 0) {
		throw new SyntaxError(`${file}: ${parsed.errors[0]!.message}`);
	}

	const names = new Set<string>();
	for (const node of parsed.program.body as any[]) {
		if (node.type === "ExportDefaultDeclaration") {
			names.add("default");
		} else if (node.type === "ExportAllDeclaration") {
			if (node.exportKind === "type") continue;
			throw new Error(
				`${file}: \`export *\` is not allowed in a page or a layout: their exports must be known by name`,
			);
		} else if (node.type === "ExportNamedDeclaration") {
			if (node.exportKind === "type") continue;

			const declaration = node.declaration;
			if (declaration?.type === "VariableDeclaration") {
				for (const declarator of declaration.declarations) {
					if (declarator.id.type !== "Identifier") {
						throw new Error(
							`${file}: a page's or a layout's export cannot be a destructuring pattern: declare each export by its name`,
						);
					}

					names.add(declarator.id.name);
				}
			} else if (
				declaration?.type === "FunctionDeclaration" ||
				declaration?.type === "ClassDeclaration"
			) {
				names.add(declaration.id.name);
			}

			for (const specifier of node.specifiers ?? []) {
				if (specifier.exportKind === "type") continue;
				const exported = specifier.exported;
				names.add(
					exported.type === "Identifier" ? exported.name : exported.value,
				);
			}
		}
	}

	return names;
}

/**
 * Generates the server's routes file: each layout's chain, the types of what
 * each page and layout receives, and a plugin with every page's routes.
 *
 * @param exportsOfModule Returns the names that a module exports. Throws for a
 * name that is not a known export of a page or a layout.
 * @param leftOut The files that are not pages of the app (`"none"`). A server
 * function has no route when its module is one of them, or is under a layout
 * that only has such files.
 * @param modules The modules that the plugins have for the server.
 */
export function generateRoutes(
	routes: readonly ResolvedRoute[],
	exportsOfModule: (module: string) => ReadonlySet<string>,
	options: Resolved,
	serverForms: readonly ScannedForm[] = [],
	leftOut: readonly Route[] = [],
	modules: PluginModules = NO_MODULES,
): string {
	const here = posix.dirname(options.file);
	const specifier = (module: string) => {
		const path = posix.relative(here, module);
		return JSON.stringify(path.startsWith(".") ? path : "./" + path);
	};
	const key = (module: string) => {
		const inDir = module.startsWith(options.dir + "/")
			? module.slice(options.dir.length + 1)
			: module;
		return JSON.stringify(inDir.replace(/\.[^./]+$/, ""));
	};

	const known = (module: string, allowed: string[], what: string) => {
		const names = exportsOfModule(module);
		for (const name of names) {
			if (allowed.includes(name)) continue;
			const hint = HINTS[name];
			throw new Error(
				`${module}: a ${what} cannot export \`${name}\`` +
					(hint && allowed.includes(hint)
						? `. Did you mean \`${hint}\`?`
						: ".") +
					` What it can export: ${allowed.join(", ")}, and types`,
			);
		}

		// A load of both sides is its level's only one: beside another,
		// nobody could say whose data the level has.
		for (const other of ["serverLoad", "clientLoad"]) {
			if (names.has("load") && names.has(other)) {
				throw new Error(
					`${module} exports \`load\` and \`${other}\`. \`load\` must be the only load function of a ${what}, since it runs on the server and in the browser. Keep \`load\` alone, or use \`serverLoad\` with \`clientLoad\``,
				);
			}
		}

		// And so is a before-load of both sides, among the before-loads.
		for (const other of ["serverBeforeLoad", "clientBeforeLoad"]) {
			if (names.has("beforeLoad") && names.has(other)) {
				throw new Error(
					`${module} exports \`beforeLoad\` and \`${other}\`. \`beforeLoad\` must be the only before-load function of a ${what}, since it runs on the server and in the browser. Keep \`beforeLoad\` alone, or use \`serverBeforeLoad\` with \`clientBeforeLoad\``,
				);
			}
		}

		return names;
	};

	interface Layout {
		module: string;
		name: string;
		exports: ReadonlySet<string>;
		parent: Layout | undefined;
		depth: number;
		// What imports the layout's assets, when a page is given any.
		assets: string;
		// The chain after the layout's hooks, whose context its before-load
		// and its load are given, and the chain that the levels under it go
		// on from, with the layout's before-load.
		before: string;
		chain: string;
		// The patterns of the pages under it.
		patterns: string[];
	}

	const sorted = inOrder(routes);

	// A server function has no route when its module is no page of the app,
	// or is under a layout without a page: it is behind nothing.
	const placed = serverForms.filter(
		(made) =>
			placeOfCall(made.file, sorted, options.dir, leftOut).gone === undefined,
	);

	// Two pages at one path are a page behind a condition and the page for
	// when it does not hold: the first, in the order of their files, says
	// `NO_MATCH` and Bartok asks the next, as the browser does after a load
	// of its own said it. So the first has to have something that can say
	// it, in a level that the next is not behind too. Without one the next is never reached, and that is two files
	// which say one path by mistake (a folder or two dashes, a parameter
	// by another name, a character or its percent-encoding). Bartok's own
	// matcher says what is the same path to it.
	const taken = new RouteMatcher<{ last: ResolvedRoute }>();
	// The pages that answer when another has said that it is not there.
	const afterAnother = new Set<string>();
	for (const route of sorted) {
		const same = taken.add("GET", route.pattern, { last: route });
		if (!same) continue;
		afterAnother.add(route.page);
		const before = same.last;
		if (
			![...before.layouts, before.page].some(
				(module) =>
					!route.layouts.includes(module) &&
					DECLINING_EXPORTS.some((name) => exportsOfModule(module).has(name)),
			)
		) {
			throw new Error(
				`${before.page} and ${route.page} are pages at the same path, ${route.pattern}, and the second would never be reached: the first has no export that can return \`NO_MATCH\` (${DECLINING_EXPORTS.join(", ")}), neither its own nor a layout's that the second is not in`,
			);
		}

		same.last = route;
	}

	// The server forms that a form of each page can be sent to: those of
	// the page's own module, and those of a module that the page is under
	// the layouts of. A module outside the folder of the pages counts as
	// one of that folder itself.
	const everyLayout = new Set(sorted.flatMap((route) => route.layouts));
	const everyPage = new Set(sorted.map((route) => route.page));
	const above = (file: string) => {
		const folder = file.startsWith(options.dir + "/")
			? posix.dirname(file)
			: options.dir;
		return [...everyLayout].filter((layout) =>
			(folder + "/").startsWith(posix.dirname(layout) + "/"),
		);
	};
	const sentForms = placed.filter((form) => form.kind === "form");
	const guards = new Map(
		sentForms.map((form) => [form, above(form.file)] as const),
	);
	const formsOf = (route: ResolvedRoute) =>
		sentForms.filter((form) =>
			everyPage.has(form.file)
				? form.file === route.page
				: guards.get(form)!.every((layout) => route.layouts.includes(layout)),
		);
	// One table for the pages that have the same ones.
	const tables = new Map<string, string>();
	const formTables: string[] = [];
	const tableOf = (route: ResolvedRoute): string | undefined => {
		const own = formsOf(route);
		if (own.length === 0) return undefined;

		// A server form runs behind the layouts above its module, which are
		// the outermost ones of the page: so before the level after them. A
		// page's own runs after every level, and has no number.
		const levels = own.flatMap((form) =>
			form.file === route.page
				? []
				: [
						`${JSON.stringify(form.id)}: ${Math.max(
							0,
							...guards
								.get(form)!
								.map((layout) => route.layouts.indexOf(layout) + 1),
						)}`,
					],
		);

		const key = own.map((form) => form.id).join() + "|" + levels.join();
		let name = tables.get(key);
		if (name === undefined) {
			name = `f${tables.size}`;
			tables.set(key, name);
			formTables.push(
				`const ${name} = forms(`,
				`\t{`,
				...own.flatMap((form) => [
					`\t\t// \`${form.name}\` of ${form.file}`,
					`\t\t${JSON.stringify(form.id)}: () => import(${specifier(form.file)}),`,
				]),
				`\t},`,
				`\t{ ${levels.join(", ")} },`,
				`);`,
			);
		}

		return name;
	};

	const layouts = new Map<string, Layout>();
	const imports: string[] = [];
	const chains: string[] = [];

	// What the app has before the pages, if it said: the type of a chain,
	// which every level begins with and the plugin requires.
	const { context } = options;
	if (context) {
		imports.push(
			`import type { ${context.export} as outside } from ${specifier(context.module)};`,
		);
	}

	// The pages' addresses, if the app has such: the server's routes are
	// given them before anything else.
	if (options.addresses) {
		const { module, export: name } = options.addresses;
		imports.push(
			name === "default"
				? `import addresses from ${specifier(module)};`
				: `import { ${name === "addresses" ? name : `${name} as addresses`} } from ${specifier(module)};`,
		);
	}

	// And what the app has for `localizedRoutes()`: a chain for an address,
	// a language for a visitor.
	if (options.addresses && options.localized) {
		const { module, export: name } = options.localized;
		imports.push(
			name === "default"
				? `import localized from ${specifier(module)};`
				: `import { ${name === "localized" ? name : `${name} as localized`} } from ${specifier(module)};`,
		);
	}

	// What the plugins have: hooks for every level, which the outermost
	// chain begins with, routes, and what is called for each document.
	const ofPlugin = (module: string) =>
		rendererSpecifier(module, options.root, options.file);
	const pluginHooks = importModules(modules.serverHooks, "hooks", ofPlugin);
	const pluginRoutes = importModules(modules.serverRoutes, "routes", ofPlugin);
	const pluginRender = importModules(modules.serverRender, "render", ofPlugin);
	// The services, the plugins' and then the app's: the server's factories,
	// and the types of the browser's, for the levels' types.
	const serverServices = importModules(
		modules.serverServices,
		"services",
		ofPlugin,
	);
	const clientServices = importTypes(
		modules.clientServices,
		"clientServices",
		ofPlugin,
	);
	const serviced =
		serverServices.names.length > 0 || clientServices.types.length > 0;
	// What several factories return together: a later one's service is in
	// the place of an earlier one's of the same name.
	const merged = (types: string[]) =>
		types.length === 0
			? "{}"
			: types.length === 1
				? types[0]!
				: `MergedServices<[${types.join(", ")}]>`;
	// The fourth argument of a level's types, where the app has services.
	const servicesOf = (kind: "ServerServices" | "ClientServices" | "Services") =>
		serviced ? `, ${kind}` : "";
	// With hooks of a plugin the outermost chain is no empty one, and every
	// level has to be given it.
	const hooked = pluginHooks.names.length > 0;

	// A renderer is a page's own. A layout is rendered by its pages', so
	// its pages have to agree.
	const renderers = new Map<string, string>();
	const rendererOfLayout = new Map<string, string>();
	const rendererImports: string[] = [];
	for (const route of sorted) {
		const { name, server } = route.renderer;
		if (!renderers.has(name)) {
			const local = `r${renderers.size}`;
			renderers.set(name, local);
			rendererImports.push(
				`import { renderer as ${local} } from ${JSON.stringify(rendererSpecifier(server, options.root, options.file))};`,
			);
		}

		for (const module of route.layouts) {
			const other = rendererOfLayout.get(module);
			if (other !== undefined && other !== name) {
				throw new Error(
					`${module} is a layout of pages with the renderer "${other}" and of pages with the renderer "${name}": a layout can only have one renderer`,
				);
			}

			rendererOfLayout.set(module, name);
		}
	}

	// What imports what a module needs in a document: the entry of the
	// browser, and each level. Imported when a page is asked for, and not
	// before.
	const withAssets = options.clientEntry !== false;
	const assets: string[] = [];
	const importer = (name: string, module: string) =>
		`const ${name} = () => import(${JSON.stringify(JSON.parse(specifier(module)) + "?assets")});`;
	if (options.clientEntry !== false) {
		assets.push(importer("entry", options.clientEntry));
	}

	for (const route of sorted) {
		let parent: Layout | undefined;
		for (const module of route.layouts) {
			let layout = layouts.get(module);
			if (layout) {
				if (layout.parent !== parent) {
					throw new Error(
						`${module} is a layout under ${parent?.module ?? "no layout"} for ${route.page} and under ${layout.parent?.module ?? "no layout"} for another page: a layout must have the same parent layouts everywhere it is used`,
					);
				}
			} else {
				const exports = known(module, LAYOUT_EXPORTS, "layout");
				const name = `l${layouts.size}`;
				const depth = parent ? parent.depth + 1 : 0;
				const outside = parent?.chain ?? "base";

				imports.push(`import * as ${name} from ${specifier(module)};`);
				if (withAssets) assets.push(importer(`a${name}`, module));

				layout = {
					module,
					name,
					assets: `a${name}`,
					exports,
					parent,
					depth,
					before: exports.has("serverHooks") ? `h${name}` : outside,
					chain: exports.has("serverBeforeLoad")
						? `c${name}`
						: exports.has("serverHooks")
							? `h${name}`
							: outside,
					patterns: [],
				};
				layouts.set(module, layout);
			}

			layout.patterns.push(route.pattern);
			parent = layout;
		}
	}

	// A chain of a level begins as a new one that needs the parameters of
	// the level's path, and takes the hooks of the chain outside it. A call
	// on a chain changes that chain, and the chain outside is also what the
	// other levels under it begin with.
	const start = (pattern: string, outside: string) =>
		`chain<Within<${JSON.stringify(pattern)}>${context ? " & Outside" : ""}>()` +
		(outside === "base" && !hooked ? "" : `.use(${outside})`);

	// After every page is known: a layout's parameters are those of the
	// part of the path that its pages share.
	for (const layout of layouts.values()) {
		const { name, depth, exports, parent } = layout;
		const outside = parent?.chain ?? "base";
		const prefix = prefixOf(layout.patterns);

		if (exports.has("serverHooks")) {
			chains.push(
				`const h${name} = ${start(prefix, outside)}${
					depth > 0 ? `.beforeHandler(entering(${depth}))` : ""
				}.use(${name}.serverHooks);`,
			);
		}

		if (exports.has("serverBeforeLoad")) {
			chains.push(
				`const c${name} = ${
					exports.has("serverHooks") ? `h${name}` : start(prefix, outside)
				}.beforeHandler(serverBefore(${depth}, ${name}.serverBeforeLoad));`,
			);
		}
	}

	const levels: string[] = [];
	// The levels that the server renders: the pages that are not
	// client-rendered, and their layouts.
	const rendered = new Set<string>();
	for (const route of sorted) {
		if (route.mode === "client") continue;
		rendered.add(route.page);
		for (const layout of route.layouts) rendered.add(layout);
	}

	// The type of a level's export. A file that is no script has the types
	// that the app's declarations give its format, which may not have the
	// export: the level is then typed without it, where a missing property
	// would fail the app's type check for something that nothing reads.
	const exported = (
		name: string,
		module: string,
		key: string,
		otherwise = "undefined",
	) =>
		SCRIPT.test(module)
			? `typeof ${name}.${key}`
			: `(typeof ${name} extends { ${key}: infer Exported } ? Exported : ${otherwise})`;

	const propsOf = (
		parent: Layout | undefined,
		name: string,
		exports: ReadonlySet<string>,
		module: string,
	) => {
		// A level with a load of the browser has the server's data when
		// the server renders it, and what that load gave from then on. A
		// level that only the browser renders has what that load gave from
		// its first render.
		const server = exports.has("serverLoad")
			? `DataOf<${exported(name, module, "serverLoad")}>`
			: undefined;
		const parts = [
			parent ? `Levels[${key(parent.module)}]["props"]` : undefined,
			// A load of both sides is its level's only one.
			exports.has("load")
				? `DataOf<${exported(name, module, "load")}>`
				: undefined,
			exports.has("clientLoad")
				? rendered.has(module)
					? `(${server ?? "{}"} | DataOf<${exported(name, module, "clientLoad")}>)`
					: `DataOf<${exported(name, module, "clientLoad")}>`
				: server,
			exports.has("common")
				? exported(name, module, "common", "{}")
				: undefined,
		].filter((part) => part !== undefined);
		return parts.length > 0 ? parts.join(" & ") : "{}";
	};
	// What the before-loads of one kind give, from a layout outward. Each
	// kind has locals of its own: a `serverLoad` has those of the
	// `serverBeforeLoad`s, a `clientLoad` those of the `clientBeforeLoad`s,
	// and a `load` those of the `beforeLoad`s, on the server as in the
	// browser.
	const givenBy =
		(kind: "serverBeforeLoad" | "clientBeforeLoad" | "beforeLoad") =>
		(layout: Layout | undefined): string => {
			const parts: string[] = [];
			for (let at = layout; at; at = at.parent) {
				if (at.exports.has(kind)) {
					parts.unshift(`DataOf<${exported(at.name, at.module, kind)}>`);
				}
			}

			return parts.length > 0 ? parts.join(" & ") : "{}";
		};
	const serverLocalsOf = givenBy("serverBeforeLoad");
	const localsOf = givenBy("clientBeforeLoad");
	const sharedOf = givenBy("beforeLoad");
	// What a level's `serverLoad` is given: only for a level that has one.
	// Its `locals` are those of the layout that it is, or is under.
	const serverOf = (
		module: string,
		exports: ReadonlySet<string>,
		pattern: string,
		layout: Layout | undefined,
	) =>
		exports.has("serverLoad")
			? [
					`\t\tserverLoad: ServerLoadContext<PathParams<${JSON.stringify(pattern)}>, Levels[${key(module)}]["ctx"], ${serverLocalsOf(layout)}${servicesOf("ServerServices")}>;`,
				]
			: [];
	// What a level's `clientLoad` is given: only for a level that has one.
	// Its `locals` are those of the layout that it is, or is under.
	const clientOf = (
		name: string,
		module: string,
		exports: ReadonlySet<string>,
		pattern: string,
		layout: Layout | undefined,
	) =>
		exports.has("clientLoad")
			? [
					`\t\tclientLoad: ClientLoadContext<PathParams<${JSON.stringify(pattern)}>, ${
						exports.has("serverLoad")
							? `DataOf<${exported(name, module, "serverLoad")}>`
							: "{}"
					}, ${localsOf(layout)}${servicesOf("ClientServices")}>;`,
				]
			: [];

	// What a level's `load` is given, on either side: only for a level that
	// has one.
	// Its `locals` are those of the layout that it is, or is under, and are
	// written only where a layout has a before-load of both sides.
	const loadOf = (
		module: string,
		exports: ReadonlySet<string>,
		pattern: string,
		layout: Layout | undefined,
	) => {
		if (!exports.has("load")) return [];
		const locals = sharedOf(layout);
		return [
			`\t\tload: LoadContext<PathParams<${JSON.stringify(pattern)}>, Levels[${key(module)}]["ctx"]${locals === "{}" && !serviced ? "" : `, ${locals}`}${servicesOf("Services")}>;`,
		];
	};

	for (const layout of layouts.values()) {
		const params = `{ params: PathParams<${JSON.stringify(prefixOf(layout.patterns))}> }`;
		levels.push(
			`\t${key(layout.module)}: {`,
			`\t\toutside: CtxOf<typeof ${layout.parent?.chain ?? "base"}> & ${params};`,
			`\t\tctx: CtxOf<typeof ${layout.before}> & ${params};`,
			`\t\tprops: ${propsOf(layout.parent, layout.name, layout.exports, layout.module)};`,
			...(layout.exports.has("serverBeforeLoad")
				? [
						`\t\tserverBeforeLoad: ServerBeforeLoadContext<PathParams<${JSON.stringify(prefixOf(layout.patterns))}>, Levels[${key(layout.module)}]["ctx"], ${serverLocalsOf(layout.parent)}${servicesOf("ServerServices")}>;`,
					]
				: []),
			...serverOf(
				layout.module,
				layout.exports,
				prefixOf(layout.patterns),
				layout,
			),
			...(layout.exports.has("clientBeforeLoad")
				? [
						`\t\tclientBeforeLoad: ClientBeforeLoadContext<PathParams<${JSON.stringify(prefixOf(layout.patterns))}>, ${localsOf(layout.parent)}${servicesOf("ClientServices")}>;`,
					]
				: []),
			...(layout.exports.has("beforeLoad")
				? [
						`\t\tbeforeLoad: BeforeLoadContext<PathParams<${JSON.stringify(prefixOf(layout.patterns))}>, Levels[${key(layout.module)}]["ctx"], ${sharedOf(layout.parent)}${servicesOf("Services")}>;`,
					]
				: []),
			...loadOf(
				layout.module,
				layout.exports,
				prefixOf(layout.patterns),
				layout,
			),
			...clientOf(
				layout.name,
				layout.module,
				layout.exports,
				prefixOf(layout.patterns),
				layout,
			),
			`\t\thead: HeadOf<Levels[${key(layout.module)}]["props"], PathParams<${JSON.stringify(prefixOf(layout.patterns))}>>;`,
			`\t};`,
		);
	}

	const pages: string[] = [];
	// The chain of each page, for the mutations of its own module.
	const chainOfPage = new Map<string, string>();
	sorted.forEach((route, index) => {
		const exports = known(route.page, PAGE_EXPORTS, "page");
		if (!exports.has("default")) {
			throw new Error(
				`${route.page}: a page must have its component as its default export`,
			);
		}

		const name = `p${index}`;
		const parent = layouts.get(route.layouts[route.layouts.length - 1] ?? "");
		const outside = parent?.chain ?? "base";
		let chain = outside;

		// A page with hooks is imported with the routes: a hook has to be
		// there when its route is made.
		const eager = exports.has("serverHooks");
		// Its types are read where it has a load or `common`. A file that is
		// no script and has neither is not imported for them, so an app
		// needs no declaration of the file's format for this one.
		if (
			eager ||
			SCRIPT.test(route.page) ||
			TYPED_EXPORTS.some((name) => exports.has(name))
		) {
			imports.push(
				`import ${eager ? "" : "type "}* as ${name} from ${specifier(route.page)};`,
			);
		}
		if (withAssets) assets.push(importer(`a${name}`, route.page));

		if (eager) {
			chain = `h${name}`;
			chains.push(
				`const ${chain} = ${start(route.pattern, outside)}${
					parent ? `.beforeHandler(entering(${parent.depth + 1}))` : ""
				}.use(${name}.serverHooks);`,
			);
		}

		levels.push(
			`\t${key(route.page)}: {`,
			`\t\toutside: CtxOf<typeof ${outside}> & { params: PathParams<${JSON.stringify(route.pattern)}> };`,
			`\t\tctx: CtxOf<typeof ${chain}> & { params: PathParams<${JSON.stringify(route.pattern)}> };`,
			`\t\tprops: ${propsOf(parent, name, exports, route.page)};`,
			...serverOf(route.page, exports, route.pattern, parent),
			...loadOf(route.page, exports, route.pattern, parent),
			...clientOf(name, route.page, exports, route.pattern, parent),
			`\t\thead: HeadOf<Levels[${key(route.page)}]["props"], PathParams<${JSON.stringify(route.pattern)}>>;`,
			`\t};`,
		);

		chainOfPage.set(route.page, chain);

		// A page without anything of the server has no data route, since the
		// browser does not ask for it. But it asks for the page before it at
		// the same path, and when that one says that it is not there, the
		// answer is this one's.
		const server =
			needsData(route, exportsOfModule) || afterAnother.has(route.page);
		const table = tableOf(route);

		pages.push(
			`\t.use(`,
			`\t\tpage({`,
			`\t\t\tpattern: ${JSON.stringify(route.pattern)},`,
			`\t\t\tid: ${index},`,
			`\t\t\trenderer: ${renderers.get(route.renderer.name)!},`,
			...(route.layouts.length > 0
				? [
						`\t\t\tlayouts: [${route.layouts.map((module) => layouts.get(module)!.name).join(", ")}],`,
					]
				: []),
			`\t\t\tpage: ${eager ? name : `() => import(${specifier(route.page)})`},`,
			...(chain === "base" && !hooked ? [] : [`\t\t\tchain: ${chain},`]),
			...(withAssets
				? [
						`\t\t\tassets: [${[
							"entry",
							...route.layouts.map((module) => layouts.get(module)!.assets),
							`a${name}`,
						].join(", ")}],`,
					]
				: []),
			...(server ? [] : [`\t\t\tdata: false,`]),
			...(route.mode === "client"
				? [
						`\t\t\tmode: "client",`,
						...(route.data ? [`\t\t\tload: true,`] : []),
					]
				: pluginRender.names.length > 0
					? [`\t\t\trender: [${pluginRender.names.join(", ")}],`]
					: []),
			...(table === undefined ? [] : [`\t\t\tforms: ${table},`]),
			...(serverServices.names.length > 0 ? [`\t\t\tservices,`] : []),
			`\t\t}),`,
			`\t)`,
		);
	});

	// The mutations and the queries, each a route behind the layouts above
	// its module: one list for those of a kind that are behind the same
	// ones.
	const behind = new Map<
		string,
		{ kind: string; prefix: string; chain: string; made: ScannedForm[] }
	>();
	for (const made of placed) {
		if (made.kind === "form") continue;

		const place = placeOfCall(made.file, sorted, options.dir);
		const chain =
			place.page !== undefined
				? chainOfPage.get(place.page)!
				: place.layout !== undefined
					? layouts.get(place.layout)!.chain
					: "base";
		const key = made.kind + "|" + chain + "|" + place.prefix;
		const group = behind.get(key);
		if (group) group.made.push(made);
		else {
			behind.set(key, {
				kind: made.kind === "query" ? "queries" : "mutations",
				prefix: place.prefix,
				chain,
				made: [made],
			});
		}
	}

	for (const { kind, prefix, chain, made } of behind.values()) {
		pages.push(
			`\t.use(`,
			`\t\t${kind}({`,
			`\t\t\tprefix: ${JSON.stringify(prefix)},`,
			...(chain === "base" && !hooked ? [] : [`\t\t\tchain: ${chain},`]),
			`\t\t\tload: {`,
			...made.flatMap((one) => [
				`\t\t\t\t// \`${one.name}\` of ${one.file}`,
				`\t\t\t\t${JSON.stringify(one.id)}: () => import(${specifier(one.file)}),`,
			]),
			`\t\t\t},`,
			...(serverServices.names.length > 0 ? [`\t\t\tservices,`] : []),
			`\t\t}),`,
			`\t)`,
		);
	}

	const body = [
		...imports,
		``,
		`// Each level's chain: its hooks and its before-load, after the chains of`,
		`// the levels around it.${context ? " The outermost chain is the one that the app uses" : ""}`,
		...(context ? [`// before the pages, which the pages require.`] : []),
		...(hooked
			? [`// It begins with the hooks that the plugins have for every page.`]
			: []),
		...(context ? [`type Outside = CtxOf<typeof outside>;`] : []),
		`const base = chain${context ? "<Outside>" : ""}()${pluginHooks.names
			.map((name) => `.use(${name})`)
			.join("")};`,
		...chains,
		...(serverServices.names.length > 0
			? [
					``,
					`// The factories of a request's services, the plugins' and then the app's.`,
					`const services = [${serverServices.names.join(", ")}];`,
				]
			: []),
		...(assets.length > 0
			? [
					``,
					`// The assets that a document needs for the browser's entry and each level.`,
					...assets,
				]
			: []),
		``,
		`/**`,
		` * The types of each page and layout: the context that its hooks start from`,
		` * (\`chain<Levels["layout"]["outside"]>()\`), the context after them (\`ctx\`),`,
		` * the argument of each load function and before-load function that it has,`,
		` * by the function's name, its component's props, and its \`head\`.`,
		` */`,
		`export interface Levels {`,
		...levels,
		`}`,
		``,
		...(serviced
			? [
					`/** The services of a request, which the server's functions have. */`,
					`export type ServerServices = ${merged(serverServices.names.map((name) => `ReturnType<typeof ${name}>`))};`,
					``,
					`/** The browser's services, which the browser's functions have. */`,
					`export type ClientServices = ${merged(clientServices.types)};`,
					``,
					`/**`,
					` * The services of a \`load\`, a \`beforeLoad\`, and a component`,
					options.spa
						? ` * (\`useServices<Services>()\`): the browser's, since the app has no server.`
						: ` * (\`useServices<Services>()\`), which run on both sides: those that both`,
					...(options.spa ? [] : [` * sides have, by their names.`]),
					` */`,
					options.spa
						? `export type Services = ClientServices;`
						: `export type Services = SharedServices<ServerServices, ClientServices>;`,
					``,
				]
			: []),
		`/**`,
		` * The pattern of each page's route. \`usePattern<Pattern>()\` returns the`,
		` * pattern of the page that a component is rendered on.`,
		` */`,
		...(sorted.length > 0
			? [
					`export type Pattern =`,
					...[...new Set(sorted.map((route) => route.pattern))].map(
						(pattern, index, all) =>
							`\t| ${JSON.stringify(pattern)}${index === all.length - 1 ? ";" : ""}`,
					),
				]
			: [`export type Pattern = never;`]),
		...(formTables.length > 0
			? [
					``,
					`// The server forms. A form can be submitted from the pages that are under`,
					`// the layouts above the form's module.`,
					...formTables,
				]
			: []),
		``,
		...(behind.size > 0
			? [
					`/**`,
					` * The pages' routes, for the server, and the routes of the server functions`,
					` * that the browser calls. A function's route is behind the layouts above`,
					` * its module.`,
					` */`,
				]
			: [`/** The pages' routes, for the server. */`]),
		`export const pages = plugin${context ? "<Outside>" : ""}()${pluginRoutes.names
			.map((name) => `\n\t.use(${name})`)
			.join(
				"",
			)}${pages.length > 0 ? (options.addresses ? `\n\t.use(localizedPages(addresses${options.localized ? ", localized" : ""}))` : "") + "\n\t.use(reserved())\n" + pages.join("\n") : ""};`,
		``,
	].join("\n");

	// Only what the file uses is imported, for a project that refuses an
	// import that is not used.
	// A function is looked for as it is called, and a type as it is given
	// its arguments: the comments and the paths have the same words.
	const used = (names: string[]) =>
		names.filter((name) =>
			name.startsWith("type ")
				? // As a whole name: `LoadContext` ends two others.
					new RegExp(`(?<![\\w$])${name.slice(5)}<`).test(body)
				: body.includes(name + "("),
		);
	const fromBartok = ["chain", "plugin", ...used(["type PathParams"])];
	const fromRuntime = used([
		"entering",
		"forms",
		"localizedPages",
		"mutations",
		"page",
		"queries",
		"reserved",
		"serverBefore",
		"type ServerBeforeLoadContext",
		"type ServerLoadContext",
		"type BeforeLoadContext",
		"type ClientBeforeLoadContext",
		"type ClientLoadContext",
		"type LoadContext",
		"type CtxOf",
		"type DataOf",
		"type HeadOf",
		"type MergedServices",
		"type SharedServices",
		"type Within",
	]);

	return [
		`// Generated by the routes plugin from the pages and the layouts.`,
		`// Do not edit: it is generated again when they change.`,
		`/* eslint-disable */`,
		`import { ${fromBartok.join(", ")} } from "bartokjs";`,
		...(fromRuntime.length > 0
			? [
					`import {`,
					...fromRuntime.map((name) => `\t${name},`),
					`} from ${JSON.stringify(options.runtime)};`,
				]
			: []),
		...rendererImports,
		...pluginHooks.lines,
		...pluginRoutes.lines,
		...pluginRender.lines,
		...serverServices.lines,
		...clientServices.lines,
		body,
	].join("\n");
}

/**
 * Generates the browser's routes file: the functions that import each page and
 * its layouts, whether a page needs a request to the server, and the function
 * that finds the page for a path.
 *
 * A page's index in `routes` is the `id` that the server's file gives it, so
 * both files identify a page by the same number.
 *
 * @param modules The modules that the plugins have, of which the browser's
 * file has the hooks for the browser.
 */
export function generateClientRoutes(
	routes: readonly ResolvedRoute[],
	exportsOfModule: (module: string) => ReadonlySet<string>,
	options: Resolved,
	modules: PluginModules = NO_MODULES,
): string {
	const here = posix.dirname(options.clientFile);
	const specifier = (module: string) => {
		const path = posix.relative(here, module);
		return JSON.stringify(path.startsWith(".") ? path : "./" + path);
	};

	// One renderer for all the pages, for now: pages of another would be
	// another app in the browser, with an entry of its own, and going from
	// one to the other a page loaded in full. That is not built.
	const renderers = new Map(
		routes.map((route) => [route.renderer.name, route.renderer]),
	);
	if (renderers.size > 1) {
		throw new Error(
			`The pages have more than one renderer (${[...renderers.keys()].join(", ")}), which is not implemented for the browser yet`,
		);
	}
	const [renderer] = renderers.values();

	const pluginHooks = importModules(modules.clientHooks, "hooks", (module) =>
		rendererSpecifier(module, options.root, options.clientFile),
	);
	// The factories of the browser's services, the plugins' and then the
	// app's.
	const services = importModules(modules.clientServices, "services", (module) =>
		rendererSpecifier(module, options.root, options.clientFile),
	);

	const layouts = new Map<string, string>();
	const importers: string[] = [];
	const pages: string[] = [];
	// Bartok's own matcher, with the place of each page as what it finds.
	const matcher = new RouteMatcher<number>();

	inOrder(routes).forEach((route, index) => {
		for (const module of route.layouts) {
			if (layouts.has(module)) continue;
			const name = `l${layouts.size}`;
			layouts.set(module, name);
			importers.push(`const ${name} = () => import(${specifier(module)});`);
		}

		matcher.add("GET", route.pattern, index);
		pages.push(
			`\t{`,
			`\t\tpattern: ${JSON.stringify(route.pattern)},`,
			`\t\tlayouts: [${route.layouts.map((module) => layouts.get(module)!).join(", ")}],`,
			`\t\tpage: () => import(${specifier(route.page)}),`,
			// A constant, where it is a word: the list is typed by what is
			// written in it.
			`\t\tdata: ${
				typeof asksData(route, exportsOfModule) === "string"
					? `${JSON.stringify(asksData(route, exportsOfModule))} as const`
					: needsData(route, exportsOfModule)
			},`,
			`\t},`,
		);
	});

	// The code that Bartok's route compiler makes for the patterns. It is
	// what the server matches with, written out: nothing is made from a
	// string in the browser.
	// With addresses, the finder is made in the browser, of the server's
	// matcher itself: the addresses are the app's code, and the host that
	// decides between them is the browser's to know.
	const { addresses } = options;
	// The app's choice of the visitor's language, for the finder.
	const language = addresses ? options.clientLanguage : undefined;
	const { source, constants } = addresses
		? { source: "", constants: [] }
		: generate(matcher);

	return [
		`// Generated by the routes plugin from the pages and the layouts.`,
		`// Do not edit: it is generated again when they change.`,
		`/* eslint-disable */`,
		`// @ts-nocheck The matcher below is generated JavaScript.`,
		// First, since what a module imports is run in the order that it
		// is written in.
		...(renderer?.preamble === undefined
			? []
			: [
					`import ${JSON.stringify(rendererSpecifier(renderer.preamble, options.root, options.clientFile))};`,
				]),
		`import { ${services.names.length > 0 ? "browserServices, " : ""}${addresses ? "localizedFind" : "matcher"}${pluginHooks.names.length > 0 ? ", pluginHooks" : ""} } from ${JSON.stringify(options.clientRuntime)};`,
		...(addresses
			? [
					addresses.export === "default"
						? `import addresses from ${specifier(addresses.module)};`
						: `import { ${addresses.export === "addresses" ? "addresses" : `${addresses.export} as addresses`} } from ${specifier(addresses.module)};`,
				]
			: []),
		...(language
			? [
					language.export === "default"
						? `import language from ${specifier(language.module)};`
						: `import { ${language.export === "language" ? "language" : `${language.export} as language`} } from ${specifier(language.module)};`,
				]
			: []),
		...pluginHooks.lines,
		...services.lines,
		...(importers.length > 0 ? [``, ...importers] : []),
		``,
		`/** The pages' renderer. */`,
		renderer
			? `export { renderer } from ${JSON.stringify(rendererSpecifier(renderer.browser, options.root, options.clientFile))};`
			: `export const renderer = undefined;`,
		``,
		`/** The plugins' hooks for the browser, which \`start()\` is given. */`,
		pluginHooks.names.length > 0
			? `export const hooks = pluginHooks([${pluginHooks.names.join(", ")}]);`
			: `export const hooks = [];`,
		``,
		`/** The factories of the browser's services, which \`start()\` is given. */`,
		services.names.length > 0
			? `export const services = browserServices([${services.names.join(", ")}]);`
			: `export const services = [];`,
		``,
		`/**`,
		` * The pages, for the browser. The server refers to a page by its index in`,
		` * this array.`,
		` */`,
		`export const routes = [${pages.length > 0 ? "\n" + pages.join("\n") + "\n" : ""}];`,
		``,
		...(addresses
			? [
					`/**`,
					` * Finds the page for a path at the pages' addresses, as the server's routes`,
					` * do. The patterns are the pages' own, in the order of the routes.`,
					` */`,
					`export const find = localizedFind(`,
					`\taddresses,`,
					`\troutes.map((route) => route.pattern),`,
					// After the host and the browser's languages, which the
					// finder reads itself.
					...(language ? [`\tundefined,`, `\tundefined,`, `\tlanguage,`] : []),
					`);`,
				]
			: [
					`/** Finds the page for a path, as the server's routes do. */`,
					`export const find = matcher(`,
					`\tfunction (NOT_FOUND, BAD, decode, allow, constants) {${source}},`,
					`\t${JSON.stringify(constants)},`,
					`);`,
				]),
		``,
	].join("\n");
}

/**
 * Returns the place of a server function that the browser calls: the page whose
 * module has it, or the innermost layout above its module, and the path pattern
 * that it is under. That path is the page's own pattern, or the path that the
 * pages under the layout share.
 *
 * A module outside the pages folder counts as a module of the pages folder
 * itself.
 *
 * When the path has a parameter, `under` has the pages that the function is
 * behind, each by its index in the browser's routes. The parameter comes from
 * the page that the function is called for, which must be one of those pages.
 *
 * A function has no place when its module is a file that is not a page of the
 * app, or is under a layout that only has such files. `gone` is then that file
 * or that layout, and the generated routes do not have the function.
 *
 * @param file The function's module, as a path from Vite's root.
 * @param dir The pages folder.
 * @param leftOut The files that are not pages of the app (`"none"`).
 */
export function placeOfCall(
	file: string,
	routes: readonly ResolvedRoute[],
	dir: string,
	leftOut: readonly Route[] = [],
): {
	page?: string;
	layout?: string;
	prefix: string;
	under?: number[];
	gone?: string;
} {
	// The places of the pages that are behind what the function is.
	const placesOf = (behind: (route: ResolvedRoute) => boolean) =>
		inOrder(routes).flatMap((route, index) => (behind(route) ? [index] : []));

	const own = routes.find((route) => route.page === file);
	if (own) {
		return {
			page: file,
			prefix: own.pattern,
			...(own.pattern.includes("{") && {
				under: placesOf((route) => route === own),
			}),
		};
	}

	if (leftOut.some((route) => route.page === file)) {
		return { prefix: "/", gone: file };
	}

	const folder = file.startsWith(dir + "/") ? posix.dirname(file) : dir;
	// A layout above the module that no page has any more: the pages that
	// are left have the layouts outside it alone, and the function would be
	// behind less than its place says.
	for (const route of leftOut) {
		for (const module of route.layouts ?? []) {
			if (
				(folder + "/").startsWith(posix.dirname(module) + "/") &&
				!routes.some((kept) => kept.layouts.includes(module))
			) {
				return { prefix: "/", gone: module };
			}
		}
	}

	let layout: string | undefined;
	for (const route of routes) {
		for (const module of route.layouts) {
			const outer = posix.dirname(module);
			if (
				(folder + "/").startsWith(outer + "/") &&
				(layout === undefined || outer.length > posix.dirname(layout).length)
			) {
				layout = module;
			}
		}
	}

	if (layout === undefined) return { prefix: "/" };

	const innermost = layout;
	const behind = (route: ResolvedRoute) => route.layouts.includes(innermost);
	const prefix = prefixOf(routes.filter(behind).map((route) => route.pattern));
	return {
		layout,
		prefix,
		...(prefix.includes("{") && { under: placesOf(behind) }),
	};
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// The order of the pages in both files, which the place of a page in the
// browser's file and its `id` in the server's stand on.
const inOrder = (routes: readonly ResolvedRoute[]) =>
	[...routes].sort(
		(a, b) => compare(a.pattern, b.pattern) || compare(a.page, b.page),
	);

// Whether a page needs the server before it is shown: a level of it has
// hooks, a before-load or a load. Then it has a data route, and the browser
// asks it.
const needsData = (
	route: ResolvedRoute,
	exportsOfModule: (module: string) => ReadonlySet<string>,
) =>
	[...route.layouts, route.page].some((module) =>
		DATA_EXPORTS.some((name) => exportsOfModule(module).has(name)),
	);

// When the browser asks: at once, or, where every level that has something
// of the server has a load of the browser too, when one of those asks, or,
// where a layout has a before-load that the browser runs (its own, or
// one of both sides), when those have run.
const asksData = (
	route: ResolvedRoute,
	exportsOfModule: (module: string) => ReadonlySet<string>,
): boolean | "asked" | "waits" =>
	needsData(route, exportsOfModule) &&
	([...route.layouts, route.page].every((module) => {
		const names = exportsOfModule(module);
		return (
			names.has("clientLoad") || !DATA_EXPORTS.some((name) => names.has(name))
		);
	})
		? "asked"
		: route.layouts.some((module) => {
					const names = exportsOfModule(module);
					return names.has("clientBeforeLoad") || names.has("beforeLoad");
			  })
			? "waits"
			: true);

// The segments that every pattern begins with: what a layout knows of the
// path, whichever page under it is asked for.
function prefixOf(patterns: readonly string[]): string {
	let common: string[] | undefined;
	for (const pattern of patterns) {
		if (!pattern.startsWith("/")) return "/";
		// A rest is the page's: another page under the layout may have none.
		// It has no slash before it (`/{lang}{+notFound}`), so it is taken
		// off before the segments are compared.
		const rest = pattern.lastIndexOf("{+");
		const own = rest < 0 ? pattern : pattern.slice(0, rest);
		const segments = own.length > 1 ? own.slice(1).split("/") : [];
		if (!common) {
			common = segments;
			continue;
		}

		let length = 0;
		while (
			length < common.length &&
			length < segments.length &&
			common[length] === segments[length]
		) {
			length++;
		}

		common = common.slice(0, length);
	}

	return "/" + (common ?? []).join("/");
}
