// What a package with plugins for Bartok exports, for `test:declarations`:
// its declaration file is written here as that package's build would write
// it, and is then checked with the declarations that were built, as a
// program with `skipLibCheck: false` checks both. A type that a declaration
// file names and that is not there (a type parameter of a method of the
// chain, left in) is found so, and by nothing else.
import {
	bartok,
	chain,
	empty,
	errorMap,
	fail,
	json,
	parseText,
	plugin,
	failsWith,
	responses,
	schema,
	text,
	type BaseContext,
	type Plugin,
} from "bartokjs";
import { cookie } from "bartokjs/cookie";

interface Needs extends BaseContext {
	tenant: string;
}

export const used = chain().use(cookie());

export const usedAfterMore = chain()
	.decorate("version", 1)
	.use(cookie())
	.derive("locale", (ctx) => ctx.cookie.get("locale") ?? "en");

export const parsed = chain()
	.use(parseText())
	.derive("lines", (ctx) => ctx.body.split("\n"));

export const needing = chain<Needs>().use(cookie());

export const asPlugin = plugin().use(cookie());

export const asApp = bartok()
	.use(cookie())
	.use(asPlugin)
	.get("/", (ctx) => text(ctx.cookie.get("seen") ?? "new"));

export function localized(fallback: string) {
	return chain()
		.use(cookie())
		.derive("locale", (ctx) => ctx.cookie.get("locale") ?? fallback);
}

// A guard that declares what it answers with, as a chain and as a function,
// an error map with an entry that declares, and a chain that holds the
// handlers of its routes.
export const guard = chain()
	.use(responses({ 401: true }))
	.beforeHandler(() => empty({ status: 401 }));

export const declaredHook = responses({ 403: true }, (ctx: BaseContext) =>
	ctx.request.method === "GET" ? undefined : empty({ status: 403 }),
);

export const guardByFunction = chain().beforeHandler(declaredHook);

export const errors = errorMap({
	invalidJson: responses({ 400: true }, () => empty({ status: 400 })),
});

// An error map with a fallback, one that declares and one that does not,
// and an app whose route is answered by one.
export const errorsWithFallback = errorMap({}, ({ name, status, headers }) =>
	json({ error: name }, { status, headers }),
);

export const errorsWithDeclaredFallback = errorMap(
	{},
	responses({ 400: true }, ({ status }) => empty({ status })),
);

export const fallbackApp = bartok()
	.use(errorsWithFallback)
	.use(errorsWithDeclaredFallback)
	.get("/", (ctx) => fail(ctx, "teapot", 418));

export const answering = schema({ response: { 200: true, 404: true } });

export const declaredApp = bartok()
	.use(errors)
	.use(guard)
	.get("/", answering, () => empty({ status: 404 }));

// A guard that says the error that it failsWith, as a chain and as a function.
export const failing = chain()
	.use(failsWith({ unauthenticated: 401 }))
	.beforeHandler((ctx) => fail(ctx, "unauthenticated", 401));

export const saidHook = failsWith({ forbidden: 403 }, (ctx: BaseContext) =>
	ctx.request.method === "GET" ? undefined : fail(ctx, "forbidden", 403),
);

export const failingByFunction = chain().beforeHandler(saidHook);

export const saidApp = bartok()
	.use(
		errorMap({
			forbidden: responses({ 403: true }, () => empty({ status: 403 })),
		}),
	)
	.use(failingByFunction)
	.get("/", () => empty({ status: 204 }));

// A plugin with a route hook, with its type inferred and written out, and
// an app that uses both.
export function listing() {
	return plugin().onRoutesResolved(({ routes, add }) => {
		const patterns = routes.map((route) => route.pattern).join("\n");
		add("GET", "/routes", () => text(patterns));
	});
}

export function listingFor(): Plugin<{}, Needs> {
	return plugin<Needs>().onRoutesResolved(() => {});
}

export const listed = bartok()
	.decorate("tenant", "a")
	.use(listing())
	.use(listingFor())
	.get("/", () => empty({ status: 204 }));
