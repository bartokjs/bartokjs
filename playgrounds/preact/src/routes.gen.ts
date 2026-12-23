// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
import { chain, plugin, type PathParams } from "bartokjs";
import {
	entering,
	first,
	page,
	type CtxOf,
	type DataOf,
	type HeadOf,
	type Within,
} from "@bartokjs/pages";
import { renderer as r0 } from "@bartokjs/preact/server-suspense";
import * as l0 from "./routes/layout.tsx";
import * as l1 from "./routes/members/layout.tsx";
import type * as p0 from "./routes/(home).page.tsx";
import type * as p1 from "./routes/lazy/(lazy).page.tsx";
import type * as p2 from "./routes/members/(members).page.tsx";
import type * as p3 from "./routes/todo/(todo).page.tsx";
import type * as p4 from "./routes/[...notFound].page.tsx";

// The hooks and the before-loads of each level, after those of the
// levels outside it.
const base = chain();
const hl1 = chain<Within<"/members">>()
	.beforeHandler(entering(1))
	.use(l1.serverHooks);
const cl1 = hl1.derive("locals", first(1, l1.serverBeforeLoad));

// What the entry of the browser and each level need in a document.
const entry = () => import("./entry.client.tsx?assets");
const al0 = () => import("./routes/layout.tsx?assets");
const al1 = () => import("./routes/members/layout.tsx?assets");
const ap0 = () => import("./routes/(home).page.tsx?assets");
const ap1 = () => import("./routes/lazy/(lazy).page.tsx?assets");
const ap2 = () => import("./routes/members/(members).page.tsx?assets");
const ap3 = () => import("./routes/todo/(todo).page.tsx?assets");
const ap4 = () => import("./routes/[...notFound].page.tsx?assets");

/**
 * What each page and layout is given: the context of its before-load
 * and of its load, the props of its component, and what its `head`
 * is.
 */
export interface Levels {
	layout: {
		before: CtxOf<typeof base> & { params: PathParams<"/"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: typeof l0.common;
		head: HeadOf<Levels["layout"]["props"], PathParams<"/">>;
	};
	"members/layout": {
		before: CtxOf<typeof hl1> & { params: PathParams<"/members"> };
		ctx: CtxOf<typeof cl1> & { params: PathParams<"/members"> };
		props: Levels["layout"]["props"] & DataOf<typeof l1.serverLoad>;
		head: HeadOf<Levels["members/layout"]["props"], PathParams<"/members">>;
	};
	"(home).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["(home).page"]["props"], PathParams<"/">>;
	};
	"lazy/(lazy).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/lazy"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["lazy/(lazy).page"]["props"], PathParams<"/lazy">>;
	};
	"members/(members).page": {
		ctx: CtxOf<typeof cl1> & { params: PathParams<"/members"> };
		props: Levels["members/layout"]["props"] & DataOf<typeof p2.serverLoad>;
		head: HeadOf<
			Levels["members/(members).page"]["props"],
			PathParams<"/members">
		>;
	};
	"todo/(todo).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/todo"> };
		props: Levels["layout"]["props"] & DataOf<typeof p3.serverLoad>;
		head: HeadOf<Levels["todo/(todo).page"]["props"], PathParams<"/todo">>;
	};
	"[...notFound].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"{+notFound}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p4.serverLoad>;
		head: HeadOf<
			Levels["[...notFound].page"]["props"],
			PathParams<"{+notFound}">
		>;
	};
}

/** The routes of the pages, for the server. */
export const pages = plugin()
	.use(
		page({
			pattern: "/",
			id: 0,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/(home).page.tsx"),
			assets: [entry, al0, ap0],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/lazy",
			id: 1,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/lazy/(lazy).page.tsx"),
			assets: [entry, al0, ap1],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/members",
			id: 2,
			renderer: r0,
			layouts: [l0, l1],
			page: () => import("./routes/members/(members).page.tsx"),
			chain: cl1,
			assets: [entry, al0, al1, ap2],
		}),
	)
	.use(
		page({
			pattern: "/todo",
			id: 3,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/todo/(todo).page.tsx"),
			assets: [entry, al0, ap3],
		}),
	)
	.use(
		page({
			pattern: "{+notFound}",
			id: 4,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/[...notFound].page.tsx"),
			assets: [entry, al0, ap4],
		}),
	);
