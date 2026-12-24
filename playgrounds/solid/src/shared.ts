import { chain, type BaseContext } from "bartokjs";

/**
 * What the app has before its pages: the server's entry uses it, and the
 * written routes are told of it (`context` in `vite.config.ts`), so every
 * page and layout has it in the type of its context.
 *
 * Whether the reader says that it is a crawler, which may run no scripts.
 * The root layout has such a reader sent every page whole (its
 * `renderOptions`), and the home page says which it was. An app that is
 * more than a playground asks a library that knows them (isbot).
 */
export const shared = chain<BaseContext>().derive("crawler", (ctx) =>
	/bot|crawl|spider/i.test(ctx.request.headers.get("user-agent") ?? ""),
);
