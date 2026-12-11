import {
	App,
	empty,
	plugin,
	type Awaitable,
	type BaseContext,
	type Context,
	type HttpKind,
	type PathParams,
	type RouteDef,
	type SerializedResponse,
	type TypedResponse,
} from "@bartokjs/bartok";
import type { ComponentType } from "preact";
import { jsx, type JsxResponse } from "./jsx-response.ts";
import { App as AppComponent } from "../App.tsx";

/** A page without data: one route, which renders it. */
export function page<Path extends string>(
	path: Path,
	pageImporter: () => Promise<PageModule<{}>>,
): PagePlugin<RouteDef<"GET", Path, JsxResponse>>;

/**
 * A page with data: a route that renders it, and one that gives its data.
 *
 * The page's props are what a client gets from the data route when it
 * answers with a 200. Anything else that `load` returns (a 404, a redirect)
 * is what both routes answer with.
 *
 * The data of the page at `/foo` is at `/_app/data/foo/data.json`: see
 * `dataPath`.
 */
export function page<Path extends string, R extends TypedResponse>(
	path: Path,
	pageImporter: () => Promise<PageModule<PageProps<R>>>,
	dataImporter: () => Promise<PageDataModule<Path, R>>,
): PagePlugin<
	| RouteDef<"GET", Path, JsxResponse | Exclude<R, Loaded>>
	| RouteDef<"GET", DataPattern<Path>, R | NotData<Path>>
>;

export function page(
	path: string,
	pageImporter: () => Promise<PageModule<any>>,
	dataImporter?: () => Promise<PageDataModule<any, TypedResponse>>,
): PagePlugin<any> {
	const result = plugin().get(path, async (ctx) => {
		const { default: Component } = await pageImporter();

		const dataResponse = await (await dataImporter?.())?.load(ctx);
		const props = dataResponse?.typedBody ?? {};

		return jsx(
			<AppComponent>
				<Component {...props} />
			</AppComponent>,
		);
	});

	if (!dataImporter) return result;

	const rest = REST.exec(path)?.[1];
	if (rest === undefined) {
		return result.get(
			path === "/" ? PREFIX + SUFFIX : PREFIX + path + SUFFIX,
			async (ctx) => (await dataImporter()).load(ctx),
		);
	}

	// A pattern cannot go on after `{+rest}`, so the route takes the suffix
	// as a part of the rest, and takes it off here.
	return result.get(PREFIX + path, async (ctx) => {
		const value = ctx.params[rest]!;
		if (!value.endsWith(SUFFIX)) return empty({ status: 404 });

		const params = { ...ctx.params, [rest]: value.slice(0, -SUFFIX.length) };
		return (await dataImporter()).load({ ...ctx, params });
	});
}

const PREFIX = "/_app/data";
const SUFFIX = "/data.json";
// The name of the `{+rest}` that a pattern ends in
const REST = /\{\+([^}]+)\}$/;

/**
 * Where the data of a page is, from the page's path in a URL (not from its
 * pattern): `/foo` has it at `/_app/data/foo/data.json`, and `/` at
 * `/_app/data/data.json`. A name of its own and `.json` at its end, so that
 * it can also be a file next to the data of `/foo/bar`.
 *
 * Slashes at the end of the path are dropped.
 */
export function dataPath(pathname: string): string {
	let end = pathname.length;
	while (end > 0 && pathname[end - 1] === "/") end--;
	return PREFIX + pathname.slice(0, end) + SUFFIX;
}

/**
 * The pattern of a page's data route, from the page's pattern.
 *
 * For a page that ends in `{+rest}` it has no suffix, since a pattern cannot
 * go on after a rest. The route still answers at the same paths as any
 * other, with `/data.json` at the end.
 */
export type DataPattern<Path extends string> = Path extends "/"
	? "/_app/data/data.json"
	: Path extends RestPattern
		? `/_app/data${Path}`
		: `/_app/data${Path}/data.json`;

type RestPattern = `${string}{+${string}}`;

// What the data route of a page with a rest answers when the path does not
// end as a data path does.
type NotData<Path extends string> = Path extends RestPattern
	? TypedResponse<null, 404, undefined, null>
	: never;

/** A module with a page: its default export is the page's component. */
export interface PageModule<Props> {
	readonly default: ComponentType<Props>;
}

/** A module with a page's data. `Path` is the page's pattern. */
export interface PageDataModule<Path extends string, R extends TypedResponse> {
	readonly load: (ctx: LoadContext<Path>) => Awaitable<R>;
}

/** What `load` gets: the request and the parameters of the page's pattern. */
export type LoadContext<Path extends string> = Context<
	BaseContext,
	{ params: PathParams<Path> }
>;

/**
 * The props of a page, from what its `load` returns: the body of the 200,
 * as it is after its trip through JSON (a `Date` is a string, and so on).
 */
export type PageProps<R> = R extends {
	readonly status: infer Status;
	readonly $clientBody?: infer Body;
}
	? // A status that is not known exactly may be a 200, so it is checked too.
		200 extends Status
		? Body
		: never
	: never;

// The response of a `load` that has the page's data.
interface Loaded {
	readonly status: 200;
}

// A plugin with these routes, as `plugin()` gives it.
type PagePlugin<Routes> = App<
	BaseContext,
	{},
	TypedResponse,
	SerializedResponse,
	never,
	Routes,
	true,
	HttpKind
>;
