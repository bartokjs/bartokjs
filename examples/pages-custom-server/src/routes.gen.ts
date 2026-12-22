// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
import { chain, plugin, type PathParams } from "bartokjs";
import {
	page,
	type CtxOf,
	type DataOf,
	type HeadOf,
} from "@bartokjs/pages";
import { renderer as r0 } from "@bartokjs/react/server";
import * as l0 from "./routes/layout.tsx";
import type * as p0 from "./routes/(home).page.tsx";
import type * as p1 from "./routes/links/(links).page.tsx";
import type * as p2 from "./routes/links/[slug].page.tsx";
import type * as p3 from "./routes/[...notFound].page.tsx";

// The hooks and the before-loads of each level, after those of the
// levels outside it.
const base = chain();

// What the entry of the browser and each level need in a document.
const entry = () => import("./entry.client.tsx?assets");
const al0 = () => import("./routes/layout.tsx?assets");
const ap0 = () => import("./routes/(home).page.tsx?assets");
const ap1 = () => import("./routes/links/(links).page.tsx?assets");
const ap2 = () => import("./routes/links/[slug].page.tsx?assets");
const ap3 = () => import("./routes/[...notFound].page.tsx?assets");

/**
 * What each page and layout is given: the context of its before-load
 * and of its load, the props of its component, and what its `head`
 * is.
 */
export interface Levels {
	"layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: {};
		head: HeadOf<Levels["layout"]["props"], PathParams<"/">>;
	};
	"(home).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: Levels["layout"]["props"] & DataOf<typeof p0.serverLoad>;
		head: HeadOf<Levels["(home).page"]["props"], PathParams<"/">>;
	};
	"links/(links).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/links"> };
		props: Levels["layout"]["props"] & DataOf<typeof p1.serverLoad>;
		head: HeadOf<Levels["links/(links).page"]["props"], PathParams<"/links">>;
	};
	"links/[slug].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/links/{slug}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p2.serverLoad>;
		head: HeadOf<Levels["links/[slug].page"]["props"], PathParams<"/links/{slug}">>;
	};
	"[...notFound].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"{+notFound}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p3.serverLoad>;
		head: HeadOf<Levels["[...notFound].page"]["props"], PathParams<"{+notFound}">>;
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
		}),
	)
	.use(
		page({
			pattern: "/links",
			id: 1,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/links/(links).page.tsx"),
			assets: [entry, al0, ap1],
		}),
	)
	.use(
		page({
			pattern: "/links/{slug}",
			id: 2,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/links/[slug].page.tsx"),
			assets: [entry, al0, ap2],
		}),
	)
	.use(
		page({
			pattern: "{+notFound}",
			id: 3,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/[...notFound].page.tsx"),
			assets: [entry, al0, ap3],
		}),
	);
