import { chain, type BaseContext } from "bartokjs";
import type { RenderOptions } from "@bartokjs/react";

/**
 * What the app has before its pages: the server's entry uses it, and the
 * written routes are told of it (`context` in `vite.config.ts`), so every
 * page and layout has it in the type of its context.
 *
 * A page is sent whole to a reader that says it is a crawler, which may
 * run no scripts: all of it rendered, nothing of it waiting. An app that
 * is more than a playground asks a library that knows them (isbot).
 *
 * Said here and not in a hook of the root layout: a page under a layout
 * with hooks has to ask the server before the browser shows it.
 */
export const shared = chain<BaseContext>().derive(
	"renderOptions",
	(ctx): RenderOptions => ({
		stream: !/bot|crawl|spider/i.test(
			ctx.request.headers.get("user-agent") ?? "",
		),
	}),
);
