// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
import { chain, plugin, type PathParams } from "bartokjs";
import {
	first,
	forms,
	page,
	type CtxOf,
	type DataOf,
	type HeadOf,
	type Within,
} from "@bartokjs/pages";
import { renderer as r0 } from "@bartokjs/preact/server-suspense";
import type { shared as outside } from "./shared.ts";
import * as l0 from "./routes/layout.tsx";
import * as l1 from "./custom-routes/custom-layout-outer.tsx";
import * as l2 from "./custom-routes/custom-layout-inner.tsx";
import * as l3 from "./routes/guard/layout.tsx";
import * as l4 from "./routes/head/layout.tsx";
import * as l5 from "./routes/nav/layout.tsx";
import type * as p0 from "./routes/(home).page.tsx";
import type * as p1 from "./routes/404/deep/found.page.tsx";
import type * as p2 from "./routes/404/deep/[...notFound].page.tsx";
import type * as p3 from "./routes/before-route/links.page.tsx";
import type * as p4 from "./routes/before-route/redirected.page.tsx";
import type * as p5 from "./routes/before-route/rewritten.page.tsx";
import type * as p6 from "./routes/blocker/(blocker).page.tsx";
import type * as p7 from "./routes/blocker/elsewhere.page.tsx";
import type * as p8 from "./routes/css/(css).page.tsx";
import type * as p9 from "./custom-routes/custom-page.tsx";
import type * as p10 from "./routes/error/(error).page.tsx";
import type * as p11 from "./routes/error/intro.page.tsx";
import type * as p12 from "./routes/error/render.page.tsx";
import type * as p13 from "./routes/error/server-render.page.tsx";
import type * as p14 from "./routes/form/(form).page.tsx";
import type * as p15 from "./routes/guard/(guard).page.tsx";
import type * as p16 from "./routes/guard-links.page.tsx";
import type * as p17 from "./routes/guard/redirected.page.tsx";
import type * as p18 from "./routes/guard/rewritten.page.tsx";
import type * as p19 from "./routes/guarded-catch-all/[...path].page.tsx";
import type * as p20 from "./routes/hash-anchor/(hash-anchor).page.tsx";
import type * as p21 from "./routes/head/(head).page.tsx";
import type * as p22 from "./routes/head/elsewhere.page.tsx";
import type * as p23 from "./routes/nav/(nav).page.tsx";
import type * as p24 from "./routes/nav/a.page.tsx";
import type * as p25 from "./routes/nav/b.page.tsx";
import type * as p26 from "./routes/new-layout/(new-layout).page.tsx";
import type * as p27 from "./routes/non-ascii/😀.page.tsx";
import type * as p28 from "./routes/page-params/spread/[...rest].page.tsx";
import type * as p29 from "./routes/page-params/[param].page.tsx";
import type * as p30 from "./routes/redirect/links.page.tsx";
import type * as p31 from "./routes/redirect/shallow.page.tsx";
import type * as p32 from "./routes/redirect/target.page.tsx";
import type * as p33 from "./routes/request-context/(request-context).page.tsx";
import type * as p34 from "./routes/request-context/elsewhere.page.tsx";
import type * as p35 from "./routes/status/(status).page.tsx";
import type * as p36 from "./routes/stream/(stream).page.tsx";
import type * as p37 from "./routes/stream/broken.page.tsx";
import type * as p38 from "./routes/stream/broken-whole.page.tsx";
import type * as p39 from "./routes/stream/slow.page.tsx";
import type * as p40 from "./routes/stream/whole.page.tsx";
import type * as p41 from "./routes/title.page.tsx";
import type * as p42 from "./routes/use-id/(use-id).page.tsx";
import type * as p43 from "./routes/[...notFound].page.tsx";

// The hooks and the before-loads of each level, after those of the
// levels outside it. Outside all of them is what the app has
// before the pages, which they require: the chain that it uses there.
type Outside = CtxOf<typeof outside>;
const base = chain<Outside>();
const cl3 = chain<Within<"/guard"> & Outside>().derive("locals", first(1, l3.serverBeforeLoad));

// What the entry of the browser and each level need in a document.
const entry = () => import("./entry.client.preact.ts?assets");
const al0 = () => import("./routes/layout.tsx?assets");
const al1 = () => import("./custom-routes/custom-layout-outer.tsx?assets");
const al2 = () => import("./custom-routes/custom-layout-inner.tsx?assets");
const al3 = () => import("./routes/guard/layout.tsx?assets");
const al4 = () => import("./routes/head/layout.tsx?assets");
const al5 = () => import("./routes/nav/layout.tsx?assets");
const ap0 = () => import("./routes/(home).page.tsx?assets");
const ap1 = () => import("./routes/404/deep/found.page.tsx?assets");
const ap2 = () => import("./routes/404/deep/[...notFound].page.tsx?assets");
const ap3 = () => import("./routes/before-route/links.page.tsx?assets");
const ap4 = () => import("./routes/before-route/redirected.page.tsx?assets");
const ap5 = () => import("./routes/before-route/rewritten.page.tsx?assets");
const ap6 = () => import("./routes/blocker/(blocker).page.tsx?assets");
const ap7 = () => import("./routes/blocker/elsewhere.page.tsx?assets");
const ap8 = () => import("./routes/css/(css).page.tsx?assets");
const ap9 = () => import("./custom-routes/custom-page.tsx?assets");
const ap10 = () => import("./routes/error/(error).page.tsx?assets");
const ap11 = () => import("./routes/error/intro.page.tsx?assets");
const ap12 = () => import("./routes/error/render.page.tsx?assets");
const ap13 = () => import("./routes/error/server-render.page.tsx?assets");
const ap14 = () => import("./routes/form/(form).page.tsx?assets");
const ap15 = () => import("./routes/guard/(guard).page.tsx?assets");
const ap16 = () => import("./routes/guard-links.page.tsx?assets");
const ap17 = () => import("./routes/guard/redirected.page.tsx?assets");
const ap18 = () => import("./routes/guard/rewritten.page.tsx?assets");
const ap19 = () => import("./routes/guarded-catch-all/[...path].page.tsx?assets");
const ap20 = () => import("./routes/hash-anchor/(hash-anchor).page.tsx?assets");
const ap21 = () => import("./routes/head/(head).page.tsx?assets");
const ap22 = () => import("./routes/head/elsewhere.page.tsx?assets");
const ap23 = () => import("./routes/nav/(nav).page.tsx?assets");
const ap24 = () => import("./routes/nav/a.page.tsx?assets");
const ap25 = () => import("./routes/nav/b.page.tsx?assets");
const ap26 = () => import("./routes/new-layout/(new-layout).page.tsx?assets");
const ap27 = () => import("./routes/non-ascii/😀.page.tsx?assets");
const ap28 = () => import("./routes/page-params/spread/[...rest].page.tsx?assets");
const ap29 = () => import("./routes/page-params/[param].page.tsx?assets");
const ap30 = () => import("./routes/redirect/links.page.tsx?assets");
const ap31 = () => import("./routes/redirect/shallow.page.tsx?assets");
const ap32 = () => import("./routes/redirect/target.page.tsx?assets");
const ap33 = () => import("./routes/request-context/(request-context).page.tsx?assets");
const ap34 = () => import("./routes/request-context/elsewhere.page.tsx?assets");
const ap35 = () => import("./routes/status/(status).page.tsx?assets");
const ap36 = () => import("./routes/stream/(stream).page.tsx?assets");
const ap37 = () => import("./routes/stream/broken.page.tsx?assets");
const ap38 = () => import("./routes/stream/broken-whole.page.tsx?assets");
const ap39 = () => import("./routes/stream/slow.page.tsx?assets");
const ap40 = () => import("./routes/stream/whole.page.tsx?assets");
const ap41 = () => import("./routes/title.page.tsx?assets");
const ap42 = () => import("./routes/use-id/(use-id).page.tsx?assets");
const ap43 = () => import("./routes/[...notFound].page.tsx?assets");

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
	"src/custom-routes/custom-layout-outer": {
		before: CtxOf<typeof base> & { params: PathParams<"/custom"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/custom"> };
		props: {};
		head: HeadOf<Levels["src/custom-routes/custom-layout-outer"]["props"], PathParams<"/custom">>;
	};
	"src/custom-routes/custom-layout-inner": {
		before: CtxOf<typeof base> & { params: PathParams<"/custom"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/custom"> };
		props: Levels["src/custom-routes/custom-layout-outer"]["props"];
		head: HeadOf<Levels["src/custom-routes/custom-layout-inner"]["props"], PathParams<"/custom">>;
	};
	"guard/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/guard"> };
		ctx: CtxOf<typeof cl3> & { params: PathParams<"/guard"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["guard/layout"]["props"], PathParams<"/guard">>;
	};
	"head/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/head"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/head"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["head/layout"]["props"], PathParams<"/head">>;
	};
	"nav/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/nav"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["nav/layout"]["props"], PathParams<"/nav">>;
	};
	"(home).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/"> };
		props: Levels["layout"]["props"] & DataOf<typeof p0.serverLoad>;
		head: HeadOf<Levels["(home).page"]["props"], PathParams<"/">>;
	};
	"404/deep/found.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/404/deep/found"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["404/deep/found.page"]["props"], PathParams<"/404/deep/found">>;
	};
	"404/deep/[...notFound].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/404/deep{+notFound}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p2.serverLoad>;
		head: HeadOf<Levels["404/deep/[...notFound].page"]["props"], PathParams<"/404/deep{+notFound}">>;
	};
	"before-route/links.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/before-route/links"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["before-route/links.page"]["props"], PathParams<"/before-route/links">>;
	};
	"before-route/redirected.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/before-route/redirected"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["before-route/redirected.page"]["props"], PathParams<"/before-route/redirected">>;
	};
	"before-route/rewritten.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/before-route/rewritten"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["before-route/rewritten.page"]["props"], PathParams<"/before-route/rewritten">>;
	};
	"blocker/(blocker).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/blocker"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["blocker/(blocker).page"]["props"], PathParams<"/blocker">>;
	};
	"blocker/elsewhere.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/blocker/elsewhere"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["blocker/elsewhere.page"]["props"], PathParams<"/blocker/elsewhere">>;
	};
	"css/(css).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/css"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["css/(css).page"]["props"], PathParams<"/css">>;
	};
	"src/custom-routes/custom-page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/custom"> };
		props: Levels["src/custom-routes/custom-layout-inner"]["props"] & DataOf<typeof p9.serverLoad>;
		head: HeadOf<Levels["src/custom-routes/custom-page"]["props"], PathParams<"/custom">>;
	};
	"error/(error).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/error"> };
		props: Levels["layout"]["props"] & DataOf<typeof p10.serverLoad>;
		head: HeadOf<Levels["error/(error).page"]["props"], PathParams<"/error">>;
	};
	"error/intro.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/error/intro"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["error/intro.page"]["props"], PathParams<"/error/intro">>;
	};
	"error/render.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/error/render"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["error/render.page"]["props"], PathParams<"/error/render">>;
	};
	"error/server-render.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/error/server-render"> };
		props: Levels["layout"]["props"] & DataOf<typeof p13.serverLoad>;
		head: HeadOf<Levels["error/server-render.page"]["props"], PathParams<"/error/server-render">>;
	};
	"form/(form).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/form"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["form/(form).page"]["props"], PathParams<"/form">>;
	};
	"guard/(guard).page": {
		ctx: CtxOf<typeof cl3> & { params: PathParams<"/guard"> };
		props: Levels["guard/layout"]["props"] & DataOf<typeof p15.serverLoad>;
		head: HeadOf<Levels["guard/(guard).page"]["props"], PathParams<"/guard">>;
	};
	"guard-links.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/guard-links"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["guard-links.page"]["props"], PathParams<"/guard-links">>;
	};
	"guard/redirected.page": {
		ctx: CtxOf<typeof cl3> & { params: PathParams<"/guard/redirected"> };
		props: Levels["guard/layout"]["props"];
		head: HeadOf<Levels["guard/redirected.page"]["props"], PathParams<"/guard/redirected">>;
	};
	"guard/rewritten.page": {
		ctx: CtxOf<typeof cl3> & { params: PathParams<"/guard/rewritten"> };
		props: Levels["guard/layout"]["props"];
		head: HeadOf<Levels["guard/rewritten.page"]["props"], PathParams<"/guard/rewritten">>;
	};
	"guarded-catch-all/[...path].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/guarded-catch-all{+path}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p19.serverLoad>;
		head: HeadOf<Levels["guarded-catch-all/[...path].page"]["props"], PathParams<"/guarded-catch-all{+path}">>;
	};
	"hash-anchor/(hash-anchor).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/hash-anchor"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["hash-anchor/(hash-anchor).page"]["props"], PathParams<"/hash-anchor">>;
	};
	"head/(head).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/head"> };
		props: Levels["head/layout"]["props"];
		head: HeadOf<Levels["head/(head).page"]["props"], PathParams<"/head">>;
	};
	"head/elsewhere.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/head/elsewhere"> };
		props: Levels["head/layout"]["props"];
		head: HeadOf<Levels["head/elsewhere.page"]["props"], PathParams<"/head/elsewhere">>;
	};
	"nav/(nav).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav"> };
		props: Levels["nav/layout"]["props"];
		head: HeadOf<Levels["nav/(nav).page"]["props"], PathParams<"/nav">>;
	};
	"nav/a.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav/a"> };
		props: Levels["nav/layout"]["props"] & DataOf<typeof p24.serverLoad>;
		head: HeadOf<Levels["nav/a.page"]["props"], PathParams<"/nav/a">>;
	};
	"nav/b.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav/b"> };
		props: Levels["nav/layout"]["props"];
		head: HeadOf<Levels["nav/b.page"]["props"], PathParams<"/nav/b">>;
	};
	"new-layout/(new-layout).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/new-layout"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["new-layout/(new-layout).page"]["props"], PathParams<"/new-layout">>;
	};
	"non-ascii/😀.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/non-ascii/😀"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["non-ascii/😀.page"]["props"], PathParams<"/non-ascii/😀">>;
	};
	"page-params/spread/[...rest].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/page-params/spread{+rest}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p28.serverLoad>;
		head: HeadOf<Levels["page-params/spread/[...rest].page"]["props"], PathParams<"/page-params/spread{+rest}">>;
	};
	"page-params/[param].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/page-params/{param}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p29.serverLoad>;
		head: HeadOf<Levels["page-params/[param].page"]["props"], PathParams<"/page-params/{param}">>;
	};
	"redirect/links.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/redirect/links"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["redirect/links.page"]["props"], PathParams<"/redirect/links">>;
	};
	"redirect/shallow.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/redirect/shallow"> };
		props: Levels["layout"]["props"] & DataOf<typeof p31.serverLoad>;
		head: HeadOf<Levels["redirect/shallow.page"]["props"], PathParams<"/redirect/shallow">>;
	};
	"redirect/target.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/redirect/target"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["redirect/target.page"]["props"], PathParams<"/redirect/target">>;
	};
	"request-context/(request-context).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/request-context"> };
		props: Levels["layout"]["props"] & DataOf<typeof p33.serverLoad>;
		head: HeadOf<Levels["request-context/(request-context).page"]["props"], PathParams<"/request-context">>;
	};
	"request-context/elsewhere.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/request-context/elsewhere"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["request-context/elsewhere.page"]["props"], PathParams<"/request-context/elsewhere">>;
	};
	"status/(status).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/status"> };
		props: Levels["layout"]["props"] & DataOf<typeof p35.serverLoad>;
		head: HeadOf<Levels["status/(status).page"]["props"], PathParams<"/status">>;
	};
	"stream/(stream).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stream"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["stream/(stream).page"]["props"], PathParams<"/stream">>;
	};
	"stream/broken.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stream/broken"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["stream/broken.page"]["props"], PathParams<"/stream/broken">>;
	};
	"stream/broken-whole.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stream/broken-whole"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["stream/broken-whole.page"]["props"], PathParams<"/stream/broken-whole">>;
	};
	"stream/slow.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stream/slow"> };
		props: Levels["layout"]["props"] & DataOf<typeof p39.serverLoad>;
		head: HeadOf<Levels["stream/slow.page"]["props"], PathParams<"/stream/slow">>;
	};
	"stream/whole.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stream/whole"> };
		props: Levels["layout"]["props"] & DataOf<typeof p40.serverLoad>;
		head: HeadOf<Levels["stream/whole.page"]["props"], PathParams<"/stream/whole">>;
	};
	"title.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/title"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["title.page"]["props"], PathParams<"/title">>;
	};
	"use-id/(use-id).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/use-id"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["use-id/(use-id).page"]["props"], PathParams<"/use-id">>;
	};
	"[...notFound].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"{+notFound}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p43.serverLoad>;
		head: HeadOf<Levels["[...notFound].page"]["props"], PathParams<"{+notFound}">>;
	};
}

// The server forms, for the pages that a form can be sent to them
// from: those under the layouts above the module of a server form.
const f0 = forms({
	// `feedback` of src/routes/form/(form).page.tsx
	"487749903a": () => import("./routes/form/(form).page.tsx"),
});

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
			pattern: "/404/deep/found",
			id: 1,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/404/deep/found.page.tsx"),
			assets: [entry, al0, ap1],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/404/deep{+notFound}",
			id: 2,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/404/deep/[...notFound].page.tsx"),
			assets: [entry, al0, ap2],
		}),
	)
	.use(
		page({
			pattern: "/before-route/links",
			id: 3,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/before-route/links.page.tsx"),
			assets: [entry, al0, ap3],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/before-route/redirected",
			id: 4,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/before-route/redirected.page.tsx"),
			assets: [entry, al0, ap4],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/before-route/rewritten",
			id: 5,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/before-route/rewritten.page.tsx"),
			assets: [entry, al0, ap5],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/blocker",
			id: 6,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/blocker/(blocker).page.tsx"),
			assets: [entry, al0, ap6],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/blocker/elsewhere",
			id: 7,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/blocker/elsewhere.page.tsx"),
			assets: [entry, al0, ap7],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/css",
			id: 8,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/css/(css).page.tsx"),
			assets: [entry, al0, ap8],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/custom",
			id: 9,
			renderer: r0,
			layouts: [l1, l2],
			page: () => import("./custom-routes/custom-page.tsx"),
			assets: [entry, al1, al2, ap9],
		}),
	)
	.use(
		page({
			pattern: "/error",
			id: 10,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/(error).page.tsx"),
			assets: [entry, al0, ap10],
		}),
	)
	.use(
		page({
			pattern: "/error/intro",
			id: 11,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/intro.page.tsx"),
			assets: [entry, al0, ap11],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/error/render",
			id: 12,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/render.page.tsx"),
			assets: [entry, al0, ap12],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/error/server-render",
			id: 13,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/server-render.page.tsx"),
			assets: [entry, al0, ap13],
		}),
	)
	.use(
		page({
			pattern: "/form",
			id: 14,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/form/(form).page.tsx"),
			assets: [entry, al0, ap14],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/guard",
			id: 15,
			renderer: r0,
			layouts: [l0, l3],
			page: () => import("./routes/guard/(guard).page.tsx"),
			chain: cl3,
			assets: [entry, al0, al3, ap15],
		}),
	)
	.use(
		page({
			pattern: "/guard-links",
			id: 16,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/guard-links.page.tsx"),
			assets: [entry, al0, ap16],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/guard/redirected",
			id: 17,
			renderer: r0,
			layouts: [l0, l3],
			page: () => import("./routes/guard/redirected.page.tsx"),
			chain: cl3,
			assets: [entry, al0, al3, ap17],
		}),
	)
	.use(
		page({
			pattern: "/guard/rewritten",
			id: 18,
			renderer: r0,
			layouts: [l0, l3],
			page: () => import("./routes/guard/rewritten.page.tsx"),
			chain: cl3,
			assets: [entry, al0, al3, ap18],
		}),
	)
	.use(
		page({
			pattern: "/guarded-catch-all{+path}",
			id: 19,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/guarded-catch-all/[...path].page.tsx"),
			assets: [entry, al0, ap19],
		}),
	)
	.use(
		page({
			pattern: "/hash-anchor",
			id: 20,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/hash-anchor/(hash-anchor).page.tsx"),
			assets: [entry, al0, ap20],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/head",
			id: 21,
			renderer: r0,
			layouts: [l0, l4],
			page: () => import("./routes/head/(head).page.tsx"),
			assets: [entry, al0, al4, ap21],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/head/elsewhere",
			id: 22,
			renderer: r0,
			layouts: [l0, l4],
			page: () => import("./routes/head/elsewhere.page.tsx"),
			assets: [entry, al0, al4, ap22],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/nav",
			id: 23,
			renderer: r0,
			layouts: [l0, l5],
			page: () => import("./routes/nav/(nav).page.tsx"),
			assets: [entry, al0, al5, ap23],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/nav/a",
			id: 24,
			renderer: r0,
			layouts: [l0, l5],
			page: () => import("./routes/nav/a.page.tsx"),
			assets: [entry, al0, al5, ap24],
		}),
	)
	.use(
		page({
			pattern: "/nav/b",
			id: 25,
			renderer: r0,
			layouts: [l0, l5],
			page: () => import("./routes/nav/b.page.tsx"),
			assets: [entry, al0, al5, ap25],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/new-layout",
			id: 26,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/new-layout/(new-layout).page.tsx"),
			assets: [entry, al0, ap26],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/non-ascii/😀",
			id: 27,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/non-ascii/😀.page.tsx"),
			assets: [entry, al0, ap27],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/page-params/spread{+rest}",
			id: 28,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/page-params/spread/[...rest].page.tsx"),
			assets: [entry, al0, ap28],
		}),
	)
	.use(
		page({
			pattern: "/page-params/{param}",
			id: 29,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/page-params/[param].page.tsx"),
			assets: [entry, al0, ap29],
		}),
	)
	.use(
		page({
			pattern: "/redirect/links",
			id: 30,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/redirect/links.page.tsx"),
			assets: [entry, al0, ap30],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/redirect/shallow",
			id: 31,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/redirect/shallow.page.tsx"),
			assets: [entry, al0, ap31],
		}),
	)
	.use(
		page({
			pattern: "/redirect/target",
			id: 32,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/redirect/target.page.tsx"),
			assets: [entry, al0, ap32],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/request-context",
			id: 33,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/request-context/(request-context).page.tsx"),
			assets: [entry, al0, ap33],
		}),
	)
	.use(
		page({
			pattern: "/request-context/elsewhere",
			id: 34,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/request-context/elsewhere.page.tsx"),
			assets: [entry, al0, ap34],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/status",
			id: 35,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/status/(status).page.tsx"),
			assets: [entry, al0, ap35],
		}),
	)
	.use(
		page({
			pattern: "/stream",
			id: 36,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/(stream).page.tsx"),
			assets: [entry, al0, ap36],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/stream/broken",
			id: 37,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/broken.page.tsx"),
			assets: [entry, al0, ap37],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/stream/broken-whole",
			id: 38,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/broken-whole.page.tsx"),
			assets: [entry, al0, ap38],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/stream/slow",
			id: 39,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/slow.page.tsx"),
			assets: [entry, al0, ap39],
		}),
	)
	.use(
		page({
			pattern: "/stream/whole",
			id: 40,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/whole.page.tsx"),
			assets: [entry, al0, ap40],
		}),
	)
	.use(
		page({
			pattern: "/title",
			id: 41,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/title.page.tsx"),
			assets: [entry, al0, ap41],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "/use-id",
			id: 42,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/use-id/(use-id).page.tsx"),
			assets: [entry, al0, ap42],
			data: false,
		}),
	)
	.use(
		page({
			pattern: "{+notFound}",
			id: 43,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/[...notFound].page.tsx"),
			assets: [entry, al0, ap43],
		}),
	);
