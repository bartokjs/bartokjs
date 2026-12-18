import { chain, type BaseContext } from "bartokjs";

/**
 * What the fixture's app has before its pages (`bartok().use(shared)
 * .use(pages)`). The written routes are told of it (`context`), so every
 * level has it in its types and the pages require it.
 */
export const shared = chain<BaseContext>().derive(
	"tenant",
	(ctx) => ctx.request.headers.get("x-tenant") ?? "nobody",
);
