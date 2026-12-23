// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
import { chain, plugin, type PathParams } from "bartokjs";
import {
	forms,
	page,
	type CtxOf,
	type DataOf,
	type HeadOf,
} from "@bartokjs/pages";
import { renderer as r0 } from "@bartokjs/react/server";
import type { shared as outside } from "./shared.ts";
import * as l0 from "./routes/layout.tsx";
import type * as p0 from "./routes/(home).page.tsx";
import type * as p1 from "./routes/broken/(broken).page.tsx";
import type * as p2 from "./routes/crash/(crash).page.tsx";
import type * as p3 from "./routes/guestbook/(guestbook).page.tsx";
import type * as p4 from "./routes/held/(held).page.tsx";
import type * as p5 from "./routes/slow/(slow).page.tsx";
import type * as p6 from "./routes/[...notFound].page.tsx";

// The hooks and the before-loads of each level, after those of the
// levels outside it. Outside all of them is what the app has
// before the pages, which they require: the chain that it uses there.
type Outside = CtxOf<typeof outside>;
const base = chain<Outside>();

// What the entry of the browser and each level need in a document.
const entry = () => import("./entry.client.tsx?assets");
const al0 = () => import("./routes/layout.tsx?assets");
const ap0 = () => import("./routes/(home).page.tsx?assets");
const ap1 = () => import("./routes/broken/(broken).page.tsx?assets");
const ap2 = () => import("./routes/crash/(crash).page.tsx?assets");
const ap3 = () => import("./routes/guestbook/(guestbook).page.tsx?assets");
const ap4 = () => import("./routes/held/(held).page.tsx?assets");
const ap5 = () => import("./routes/slow/(slow).page.tsx?assets");
const ap6 = () => import("./routes/[...notFound].page.tsx?assets");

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
	"(home).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: Levels["layout"]["props"] & DataOf<typeof p0.serverLoad>;
		head: HeadOf<Levels["(home).page"]["props"], PathParams<"/">>;
	};
	"broken/(broken).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/broken"> };
		props: Levels["layout"]["props"];
		head: HeadOf<
			Levels["broken/(broken).page"]["props"],
			PathParams<"/broken">
		>;
	};
	"crash/(crash).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/crash"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["crash/(crash).page"]["props"], PathParams<"/crash">>;
	};
	"guestbook/(guestbook).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/guestbook"> };
		props: Levels["layout"]["props"] & DataOf<typeof p3.serverLoad>;
		head: HeadOf<
			Levels["guestbook/(guestbook).page"]["props"],
			PathParams<"/guestbook">
		>;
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
		props: Levels["layout"]["props"] & DataOf<typeof p6.serverLoad>;
		head: HeadOf<
			Levels["[...notFound].page"]["props"],
			PathParams<"{+notFound}">
		>;
	};
}

// The server forms, for the pages that a form can be sent to them
// from: those under the layouts above the module of a server form.
const f0 = forms(
	{
		// `clear` of src/components/ClearGuestbook.tsx
		"3bc8a2485a": () => import("./components/ClearGuestbook.tsx"),
	},
	{ "3bc8a2485a": 1 },
);
const f1 = forms(
	{
		// `clear` of src/components/ClearGuestbook.tsx
		"3bc8a2485a": () => import("./components/ClearGuestbook.tsx"),
		// `sign` of src/routes/guestbook/(guestbook).page.tsx
		"5ef5b3419b": () => import("./routes/guestbook/(guestbook).page.tsx"),
	},
	{ "3bc8a2485a": 1 },
);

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
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/broken",
			id: 1,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/broken/(broken).page.tsx"),
			assets: [entry, al0, ap1],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/crash",
			id: 2,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/crash/(crash).page.tsx"),
			assets: [entry, al0, ap2],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/guestbook",
			id: 3,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/guestbook/(guestbook).page.tsx"),
			assets: [entry, al0, ap3],
			forms: f1,
		}),
	)
	.use(
		page({
			pattern: "/held",
			id: 4,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/held/(held).page.tsx"),
			assets: [entry, al0, ap4],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/slow",
			id: 5,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/slow/(slow).page.tsx"),
			assets: [entry, al0, ap5],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "{+notFound}",
			id: 6,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/[...notFound].page.tsx"),
			assets: [entry, al0, ap6],
			forms: f0,
		}),
	);
