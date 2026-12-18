// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
import { chain, plugin, type PathParams } from "bartokjs";
import {
	entering,
	first,
	further,
	page,
	type CtxOf,
	type DataOf,
	type Within,
} from "../../index.ts";
import { renderer as r0 } from "@bartokjs/preact/server";
import type { shared as outside } from "./shared.ts";
import * as l0 from "./routes/layout.ts";
import * as l1 from "./routes/admin/layout.ts";
import * as l2 from "./routes/admin/[org]/layout.ts";
import type * as p0 from "./routes/(home).page.ts";
import type * as p1 from "./routes/admin/[org]/(org).page.ts";
import * as p2 from "./routes/admin/[org]/members/[id].page.ts";
import type * as p3 from "./routes/[...rest].page.ts";

// The hooks and the before-loads of each level, after those of the
// levels outside it. Outside all of them is what the app has
// before the pages, which they require: the chain that it uses there.
type Outside = CtxOf<typeof outside>;
const base = chain<Outside>();
const hl0 = chain<Within<"/"> & Outside>().use(l0.serverHooks);
const cl1 = chain<Within<"/admin/{org}"> & Outside>().use(hl0).derive("locals", first(1, l1.serverBeforeLoad));
const hl2 = chain<Within<"/admin/{org}"> & Outside>().use(cl1).beforeHandler(entering(2)).use(l2.serverHooks);
const cl2 = hl2.refine("locals", further(2, l2.serverBeforeLoad));
const hp2 = chain<Within<"/admin/{org}/members/{id}"> & Outside>().use(cl2).beforeHandler(entering(3)).use(p2.serverHooks);

/**
 * What each page and layout is given: the context of its before-load
 * and of its load, and the props of its component.
 */
export interface Levels {
	"layout": {
		before: CtxOf<typeof hl0> & { params: PathParams<"/"> };
		ctx: CtxOf<typeof hl0> & { params: PathParams<"/"> };
		props: typeof l0.common;
	};
	"admin/layout": {
		before: CtxOf<typeof hl0> & { params: PathParams<"/admin/{org}"> };
		ctx: CtxOf<typeof cl1> & { params: PathParams<"/admin/{org}"> };
		props: Levels["layout"]["props"];
	};
	"admin/[org]/layout": {
		before: CtxOf<typeof hl2> & { params: PathParams<"/admin/{org}"> };
		ctx: CtxOf<typeof cl2> & { params: PathParams<"/admin/{org}"> };
		props: Levels["admin/layout"]["props"] & DataOf<typeof l2.serverLoad>;
	};
	"(home).page": {
		ctx: CtxOf<typeof hl0> & { params: PathParams<"/"> };
		props: Levels["layout"]["props"];
	};
	"admin/[org]/(org).page": {
		ctx: CtxOf<typeof cl2> & { params: PathParams<"/admin/{org}"> };
		props: Levels["admin/[org]/layout"]["props"] & DataOf<typeof p1.serverLoad>;
	};
	"admin/[org]/members/[id].page": {
		ctx: CtxOf<typeof hp2> & { params: PathParams<"/admin/{org}/members/{id}"> };
		props: Levels["admin/[org]/layout"]["props"] & DataOf<typeof p2.serverLoad>;
	};
	"[...rest].page": {
		ctx: CtxOf<typeof hl0> & { params: PathParams<"{+rest}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p3.serverLoad>;
	};
}

/** The routes of the pages, for the server. */
export const pages = plugin<Outside>()
	.use(
		page({
			pattern: "/",
			id: 0,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/(home).page.ts"),
			chain: hl0,
		}),
	)
	.use(
		page({
			pattern: "/admin/{org}",
			id: 1,
			renderer: r0,
			layouts: [l0, l1, l2],
			page: () => import("./routes/admin/[org]/(org).page.ts"),
			chain: cl2,
		}),
	)
	.use(
		page({
			pattern: "/admin/{org}/members/{id}",
			id: 2,
			renderer: r0,
			layouts: [l0, l1, l2],
			page: p2,
			chain: hp2,
		}),
	)
	.use(
		page({
			pattern: "{+rest}",
			id: 3,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/[...rest].page.ts"),
			chain: hl0,
		}),
	);
