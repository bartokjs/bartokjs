// What a package with plugins for Bartok exports, for `test:declarations`:
// its declaration file is written here as that package's build would write
// it, and is then checked with the declarations that were built, as a
// program with `skipLibCheck: false` checks both. A type that a declaration
// file names and that is not there (a type parameter of a method of the
// chain, left in) is found so, and by nothing else.
import {
	bartok,
	chain,
	cookie,
	parseText,
	plugin,
	text,
	type BaseContext,
} from "bartokjs";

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
