// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
import { chain, plugin, type PathParams } from "bartokjs";
import {
	entering,
	page,
	type CtxOf,
	type DataOf,
	type HeadOf,
	type Within,
} from "@bartokjs/pages";
import { renderer as r0 } from "@bartokjs/react/server";
import type { shared as outside } from "./shared.ts";
import * as l0 from "./routes/layout.tsx";
import type * as p0 from "./routes/(home).page.tsx";
import * as p1 from "./routes/broken/(broken).page.tsx";
import type * as p2 from "./routes/held/(held).page.tsx";
import type * as p3 from "./routes/slow/(slow).page.tsx";
import type * as p4 from "./routes/[...notFound].page.tsx";

// The hooks and the before-loads of each level, after those of the
// levels outside it. Outside all of them is what the app has
// before the pages, which they require: the chain that it uses there.
type Outside = CtxOf<typeof outside>;
const base = chain<Outside>();
const hp1 = chain<Within<"/broken"> & Outside>().beforeHandler(entering(1)).use(p1.serverHooks);

// What the entry of the browser and each level need in a document.
const entry = () => import("./entry.client.tsx?assets");
const al0 = () => import("./routes/layout.tsx?assets");
const ap0 = () => import("./routes/(home).page.tsx?assets");
const ap1 = () => import("./routes/broken/(broken).page.tsx?assets");
const ap2 = () => import("./routes/held/(held).page.tsx?assets");
const ap3 = () => import("./routes/slow/(slow).page.tsx?assets");
const ap4 = () => import("./routes/[...notFound].page.tsx?assets");

/**
 * What each page and layout is given: the context of its before-load
 * and of its load, the props of its component, and what its `head`
 * is.
 */
export interface Levels {
	"layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: typeof l0.common;
		head: HeadOf<Levels["layout"]["props"], PathParams<"/">>;
	};
	"(home).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: Levels["layout"]["props"] & DataOf<typeof p0.serverLoad>;
		head: HeadOf<Levels["(home).page"]["props"], PathParams<"/">>;
	};
	"broken/(broken).page": {
		ctx: CtxOf<typeof hp1> & { params: PathParams<"/broken"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["broken/(broken).page"]["props"], PathParams<"/broken">>;
	};
	"held/(held).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/held"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["held/(held).page"]["props"], PathParams<"/held">>;
	};
	"slow/(slow).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/slow"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["slow/(slow).page"]["props"], PathParams<"/slow">>;
	};
	"[...notFound].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"{+notFound}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p4.serverLoad>;
		head: HeadOf<Levels["[...notFound].page"]["props"], PathParams<"{+notFound}">>;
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
			page: () => import("./routes/(home).page.tsx"),
			assets: [entry, al0, ap0],
		}),
	)
	.use(
		page({
			pattern: "/broken",
			id: 1,
			renderer: r0,
			layouts: [l0],
			page: p1,
			chain: hp1,
			assets: [entry, al0, ap1],
		}),
	)
	.use(
		page({
			pattern: "/held",
			id: 2,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/held/(held).page.tsx"),
			assets: [entry, al0, ap2],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/slow",
			id: 3,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/slow/(slow).page.tsx"),
			assets: [entry, al0, ap3],
			data: false,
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
