// Written by the plugin for the routes, from the pages and the layouts.
// Do not edit: it is written again when they change.
/* eslint-disable */
import { chain, plugin, type PathParams } from "bartokjs";
import {
	entering,
	first,
	forms,
	mutations,
	page,
	queries,
	type ClientBeforeLoadContext,
	type ClientLoadContext,
	type CtxOf,
	type DataOf,
	type HeadOf,
	type Within,
} from "@bartokjs/pages";
import { renderer as r0 } from "@bartokjs/preact/server-suspense";
import type { shared as outside } from "./shared.ts";
import * as l0 from "./routes/layout.tsx";
import * as l1 from "./routes/client/layout.tsx";
import * as l2 from "./custom-routes/custom-layout-outer.tsx";
import * as l3 from "./custom-routes/custom-layout-inner.tsx";
import * as l4 from "./routes/guard/layout.tsx";
import * as l5 from "./routes/head/layout.tsx";
import * as l6 from "./routes/mutate/[org]/layout.tsx";
import * as l7 from "./routes/nav/layout.tsx";
import * as l8 from "./routes/query/layout.tsx";
import * as l9 from "./routes/session/layout.tsx";
import * as l10 from "./routes/stored/layout.tsx";
import * as l11 from "./routes/theme/layout.tsx";
import type * as p0 from "./routes/(home).page.tsx";
import type * as p1 from "./routes/404/deep/found.page.tsx";
import type * as p2 from "./routes/404/deep/[...notFound].page.tsx";
import type * as p3 from "./routes/before-route/links.page.tsx";
import type * as p4 from "./routes/before-route/redirected.page.tsx";
import type * as p5 from "./routes/before-route/rewritten.page.tsx";
import type * as p6 from "./routes/blocker/(blocker).page.tsx";
import type * as p7 from "./routes/blocker/elsewhere.page.tsx";
import type * as p8 from "./routes/client/(client).page.tsx";
import type * as p9 from "./routes/client/data.page.tsx";
import type * as p10 from "./routes/client/form.page.tsx";
import type * as p11 from "./routes/client/loaded/(loaded).page.tsx";
import type * as p12 from "./routes/client/loaded/stored.page.tsx";
import type * as p13 from "./routes/client/stored.page.tsx";
import type * as p14 from "./routes/conditional/(member)/(home).page.tsx";
import type * as p15 from "./routes/conditional/(visitor)/(home).page.tsx";
import type * as p16 from "./routes/conditional/(member)/back.page.tsx";
import type * as p17 from "./routes/conditional/(visitor)/back.page.tsx";
import type * as p18 from "./routes/conditional/(member)/shell.page.tsx";
import type * as p19 from "./routes/conditional/(visitor)/shell.page.tsx";
import type * as p20 from "./routes/css/(css).page.tsx";
import type * as p21 from "./custom-routes/custom-page.tsx";
import type * as p22 from "./routes/error/(error).page.tsx";
import type * as p23 from "./routes/error/intro.page.tsx";
import type * as p24 from "./routes/error/render.page.tsx";
import type * as p25 from "./routes/error/server-render.page.tsx";
import type * as p26 from "./routes/form/(form).page.tsx";
import type * as p27 from "./routes/guard/(guard).page.tsx";
import type * as p28 from "./routes/guard-links.page.tsx";
import type * as p29 from "./routes/guard/redirected.page.tsx";
import type * as p30 from "./routes/guard/rewritten.page.tsx";
import type * as p31 from "./routes/guarded-catch-all/[...path].page.tsx";
import type * as p32 from "./routes/hash-anchor/(hash-anchor).page.tsx";
import type * as p33 from "./routes/head/(head).page.tsx";
import type * as p34 from "./routes/head/elsewhere.page.tsx";
import type * as p35 from "./routes/mutate/(mutate).page.tsx";
import type * as p36 from "./routes/mutate/elsewhere/[org].page.tsx";
import type * as p37 from "./routes/mutate/[org]/(org).page.tsx";
import type * as p38 from "./routes/nav/(nav).page.tsx";
import type * as p39 from "./routes/nav/a.page.tsx";
import type * as p40 from "./routes/nav/b.page.tsx";
import type * as p41 from "./routes/nav/content.page.tsx";
import type * as p42 from "./routes/new-layout/(new-layout).page.tsx";
import type * as p43 from "./routes/non-ascii/😀.page.tsx";
import type * as p44 from "./routes/page-params/dashed--[param]--end.page.tsx";
import type * as p45 from "./routes/page-params/spread/[...rest].page.tsx";
import type * as p46 from "./routes/page-params/[param].page.tsx";
import type * as p47 from "./routes/prerendered/(prerendered).page.tsx";
import type * as p48 from "./routes/query/(query).page.tsx";
import type * as p49 from "./routes/query/client.page.tsx";
import type * as p50 from "./routes/query/dehydrated.page.tsx";
import type * as p51 from "./routes/redirect/links.page.tsx";
import type * as p52 from "./routes/redirect/shallow.page.tsx";
import type * as p53 from "./routes/redirect/target.page.tsx";
import type * as p54 from "./routes/refetch/(refetch).page.tsx";
import type * as p55 from "./routes/request-context/(request-context).page.tsx";
import type * as p56 from "./routes/request-context/elsewhere.page.tsx";
import type * as p57 from "./routes/session/(session).page.tsx";
import type * as p58 from "./routes/sides/(sides).page.tsx";
import type * as p59 from "./routes/status/(status).page.tsx";
import type * as p60 from "./routes/stored/(stored).page.tsx";
import type * as p61 from "./routes/stored/cached.page.tsx";
import type * as p62 from "./routes/stored/plain.page.tsx";
import type * as p63 from "./routes/stored/same.page.tsx";
import type * as p64 from "./routes/stream/(stream).page.tsx";
import type * as p65 from "./routes/stream/broken.page.tsx";
import type * as p66 from "./routes/stream/broken-whole.page.tsx";
import type * as p67 from "./routes/stream/slow.page.tsx";
import type * as p68 from "./routes/stream/whole.page.tsx";
import type * as p69 from "./routes/theme/(theme).page.tsx";
import type * as p70 from "./routes/theme/client.page.tsx";
import type * as p71 from "./routes/theme/loaded.page.tsx";
import type * as p72 from "./routes/theme/other.page.tsx";
import type * as p73 from "./routes/title.page.tsx";
import type * as p74 from "./routes/use-id/(use-id).page.tsx";
import type * as p75 from "./routes/[...notFound].page.tsx";

// The hooks and the before-loads of each level, after those of the
// levels outside it. Outside all of them is what the app has
// before the pages, which they require: the chain that it uses there.
type Outside = CtxOf<typeof outside>;
const base = chain<Outside>();
const cl4 = chain<Within<"/guard"> & Outside>().derive("locals", first(1, l4.serverBeforeLoad));
const cl6 = chain<Within<"/mutate/{org}"> & Outside>().derive("locals", first(1, l6.serverBeforeLoad));
const hl8 = chain<Within<"/query"> & Outside>().beforeHandler(entering(1)).use(l8.serverHooks);
const cl9 = chain<Within<"/session"> & Outside>().derive("locals", first(1, l9.serverBeforeLoad));

// What the entry of the browser and each level need in a document.
const entry = () => import("./entry.client.preact.ts?assets");
const al0 = () => import("./routes/layout.tsx?assets");
const al1 = () => import("./routes/client/layout.tsx?assets");
const al2 = () => import("./custom-routes/custom-layout-outer.tsx?assets");
const al3 = () => import("./custom-routes/custom-layout-inner.tsx?assets");
const al4 = () => import("./routes/guard/layout.tsx?assets");
const al5 = () => import("./routes/head/layout.tsx?assets");
const al6 = () => import("./routes/mutate/[org]/layout.tsx?assets");
const al7 = () => import("./routes/nav/layout.tsx?assets");
const al8 = () => import("./routes/query/layout.tsx?assets");
const al9 = () => import("./routes/session/layout.tsx?assets");
const al10 = () => import("./routes/stored/layout.tsx?assets");
const al11 = () => import("./routes/theme/layout.tsx?assets");
const ap0 = () => import("./routes/(home).page.tsx?assets");
const ap1 = () => import("./routes/404/deep/found.page.tsx?assets");
const ap2 = () => import("./routes/404/deep/[...notFound].page.tsx?assets");
const ap3 = () => import("./routes/before-route/links.page.tsx?assets");
const ap4 = () => import("./routes/before-route/redirected.page.tsx?assets");
const ap5 = () => import("./routes/before-route/rewritten.page.tsx?assets");
const ap6 = () => import("./routes/blocker/(blocker).page.tsx?assets");
const ap7 = () => import("./routes/blocker/elsewhere.page.tsx?assets");
const ap8 = () => import("./routes/client/(client).page.tsx?assets");
const ap9 = () => import("./routes/client/data.page.tsx?assets");
const ap10 = () => import("./routes/client/form.page.tsx?assets");
const ap11 = () => import("./routes/client/loaded/(loaded).page.tsx?assets");
const ap12 = () => import("./routes/client/loaded/stored.page.tsx?assets");
const ap13 = () => import("./routes/client/stored.page.tsx?assets");
const ap14 = () => import("./routes/conditional/(member)/(home).page.tsx?assets");
const ap15 = () => import("./routes/conditional/(visitor)/(home).page.tsx?assets");
const ap16 = () => import("./routes/conditional/(member)/back.page.tsx?assets");
const ap17 = () => import("./routes/conditional/(visitor)/back.page.tsx?assets");
const ap18 = () => import("./routes/conditional/(member)/shell.page.tsx?assets");
const ap19 = () => import("./routes/conditional/(visitor)/shell.page.tsx?assets");
const ap20 = () => import("./routes/css/(css).page.tsx?assets");
const ap21 = () => import("./custom-routes/custom-page.tsx?assets");
const ap22 = () => import("./routes/error/(error).page.tsx?assets");
const ap23 = () => import("./routes/error/intro.page.tsx?assets");
const ap24 = () => import("./routes/error/render.page.tsx?assets");
const ap25 = () => import("./routes/error/server-render.page.tsx?assets");
const ap26 = () => import("./routes/form/(form).page.tsx?assets");
const ap27 = () => import("./routes/guard/(guard).page.tsx?assets");
const ap28 = () => import("./routes/guard-links.page.tsx?assets");
const ap29 = () => import("./routes/guard/redirected.page.tsx?assets");
const ap30 = () => import("./routes/guard/rewritten.page.tsx?assets");
const ap31 = () => import("./routes/guarded-catch-all/[...path].page.tsx?assets");
const ap32 = () => import("./routes/hash-anchor/(hash-anchor).page.tsx?assets");
const ap33 = () => import("./routes/head/(head).page.tsx?assets");
const ap34 = () => import("./routes/head/elsewhere.page.tsx?assets");
const ap35 = () => import("./routes/mutate/(mutate).page.tsx?assets");
const ap36 = () => import("./routes/mutate/elsewhere/[org].page.tsx?assets");
const ap37 = () => import("./routes/mutate/[org]/(org).page.tsx?assets");
const ap38 = () => import("./routes/nav/(nav).page.tsx?assets");
const ap39 = () => import("./routes/nav/a.page.tsx?assets");
const ap40 = () => import("./routes/nav/b.page.tsx?assets");
const ap41 = () => import("./routes/nav/content.page.tsx?assets");
const ap42 = () => import("./routes/new-layout/(new-layout).page.tsx?assets");
const ap43 = () => import("./routes/non-ascii/😀.page.tsx?assets");
const ap44 = () => import("./routes/page-params/dashed--[param]--end.page.tsx?assets");
const ap45 = () => import("./routes/page-params/spread/[...rest].page.tsx?assets");
const ap46 = () => import("./routes/page-params/[param].page.tsx?assets");
const ap47 = () => import("./routes/prerendered/(prerendered).page.tsx?assets");
const ap48 = () => import("./routes/query/(query).page.tsx?assets");
const ap49 = () => import("./routes/query/client.page.tsx?assets");
const ap50 = () => import("./routes/query/dehydrated.page.tsx?assets");
const ap51 = () => import("./routes/redirect/links.page.tsx?assets");
const ap52 = () => import("./routes/redirect/shallow.page.tsx?assets");
const ap53 = () => import("./routes/redirect/target.page.tsx?assets");
const ap54 = () => import("./routes/refetch/(refetch).page.tsx?assets");
const ap55 = () => import("./routes/request-context/(request-context).page.tsx?assets");
const ap56 = () => import("./routes/request-context/elsewhere.page.tsx?assets");
const ap57 = () => import("./routes/session/(session).page.tsx?assets");
const ap58 = () => import("./routes/sides/(sides).page.tsx?assets");
const ap59 = () => import("./routes/status/(status).page.tsx?assets");
const ap60 = () => import("./routes/stored/(stored).page.tsx?assets");
const ap61 = () => import("./routes/stored/cached.page.tsx?assets");
const ap62 = () => import("./routes/stored/plain.page.tsx?assets");
const ap63 = () => import("./routes/stored/same.page.tsx?assets");
const ap64 = () => import("./routes/stream/(stream).page.tsx?assets");
const ap65 = () => import("./routes/stream/broken.page.tsx?assets");
const ap66 = () => import("./routes/stream/broken-whole.page.tsx?assets");
const ap67 = () => import("./routes/stream/slow.page.tsx?assets");
const ap68 = () => import("./routes/stream/whole.page.tsx?assets");
const ap69 = () => import("./routes/theme/(theme).page.tsx?assets");
const ap70 = () => import("./routes/theme/client.page.tsx?assets");
const ap71 = () => import("./routes/theme/loaded.page.tsx?assets");
const ap72 = () => import("./routes/theme/other.page.tsx?assets");
const ap73 = () => import("./routes/title.page.tsx?assets");
const ap74 = () => import("./routes/use-id/(use-id).page.tsx?assets");
const ap75 = () => import("./routes/[...notFound].page.tsx?assets");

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
	"client/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/client"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/client"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["client/layout"]["props"], PathParams<"/client">>;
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
		ctx: CtxOf<typeof cl4> & { params: PathParams<"/guard"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["guard/layout"]["props"], PathParams<"/guard">>;
	};
	"head/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/head"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/head"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["head/layout"]["props"], PathParams<"/head">>;
	};
	"mutate/[org]/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/mutate/{org}"> };
		ctx: CtxOf<typeof cl6> & { params: PathParams<"/mutate/{org}"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["mutate/[org]/layout"]["props"], PathParams<"/mutate/{org}">>;
	};
	"nav/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/nav"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["nav/layout"]["props"], PathParams<"/nav">>;
	};
	"query/layout": {
		before: CtxOf<typeof hl8> & { params: PathParams<"/query"> };
		ctx: CtxOf<typeof hl8> & { params: PathParams<"/query"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["query/layout"]["props"], PathParams<"/query">>;
	};
	"session/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/session"> };
		ctx: CtxOf<typeof cl9> & { params: PathParams<"/session"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["session/layout"]["props"], PathParams<"/session">>;
	};
	"stored/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/stored"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/stored"> };
		props: Levels["layout"]["props"];
		clientBefore: ClientBeforeLoadContext<PathParams<"/stored">, {}>;
		head: HeadOf<Levels["stored/layout"]["props"], PathParams<"/stored">>;
	};
	"theme/layout": {
		before: CtxOf<typeof base> & { params: PathParams<"/theme"> };
		ctx: CtxOf<typeof base> & { params: PathParams<"/theme"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["theme/layout"]["props"], PathParams<"/theme">>;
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
	"client/(client).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/client"> };
		props: Levels["client/layout"]["props"];
		head: HeadOf<Levels["client/(client).page"]["props"], PathParams<"/client">>;
	};
	"client/data.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/client/data"> };
		props: Levels["client/layout"]["props"] & DataOf<typeof p9.serverLoad>;
		head: HeadOf<Levels["client/data.page"]["props"], PathParams<"/client/data">>;
	};
	"client/form.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/client/form"> };
		props: Levels["client/layout"]["props"];
		head: HeadOf<Levels["client/form.page"]["props"], PathParams<"/client/form">>;
	};
	"client/loaded/(loaded).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/client/loaded"> };
		props: Levels["client/layout"]["props"] & DataOf<typeof p11.serverLoad>;
		head: HeadOf<Levels["client/loaded/(loaded).page"]["props"], PathParams<"/client/loaded">>;
	};
	"client/loaded/stored.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/client/loaded/stored"> };
		props: Levels["client/layout"]["props"] & (DataOf<typeof p12.serverLoad> | DataOf<typeof p12.clientLoad>);
		client: ClientLoadContext<PathParams<"/client/loaded/stored">, DataOf<typeof p12.serverLoad>, {}>;
		head: HeadOf<Levels["client/loaded/stored.page"]["props"], PathParams<"/client/loaded/stored">>;
	};
	"client/stored.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/client/stored"> };
		props: Levels["client/layout"]["props"] & ({} | DataOf<typeof p13.clientLoad>);
		client: ClientLoadContext<PathParams<"/client/stored">, {}, {}>;
		head: HeadOf<Levels["client/stored.page"]["props"], PathParams<"/client/stored">>;
	};
	"conditional/(member)/(home).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/conditional"> };
		props: Levels["layout"]["props"] & DataOf<typeof p14.serverLoad>;
		head: HeadOf<Levels["conditional/(member)/(home).page"]["props"], PathParams<"/conditional">>;
	};
	"conditional/(visitor)/(home).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/conditional"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["conditional/(visitor)/(home).page"]["props"], PathParams<"/conditional">>;
	};
	"conditional/(member)/back.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/conditional/back"> };
		props: Levels["layout"]["props"] & DataOf<typeof p16.serverLoad>;
		head: HeadOf<Levels["conditional/(member)/back.page"]["props"], PathParams<"/conditional/back">>;
	};
	"conditional/(visitor)/back.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/conditional/back"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["conditional/(visitor)/back.page"]["props"], PathParams<"/conditional/back">>;
	};
	"conditional/(member)/shell.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/conditional/shell"> };
		props: Levels["layout"]["props"] & DataOf<typeof p18.serverLoad>;
		head: HeadOf<Levels["conditional/(member)/shell.page"]["props"], PathParams<"/conditional/shell">>;
	};
	"conditional/(visitor)/shell.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/conditional/shell"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["conditional/(visitor)/shell.page"]["props"], PathParams<"/conditional/shell">>;
	};
	"css/(css).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/css"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["css/(css).page"]["props"], PathParams<"/css">>;
	};
	"src/custom-routes/custom-page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/custom"> };
		props: Levels["src/custom-routes/custom-layout-inner"]["props"] & DataOf<typeof p21.serverLoad>;
		head: HeadOf<Levels["src/custom-routes/custom-page"]["props"], PathParams<"/custom">>;
	};
	"error/(error).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/error"> };
		props: Levels["layout"]["props"] & DataOf<typeof p22.serverLoad>;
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
		props: Levels["layout"]["props"] & DataOf<typeof p25.serverLoad>;
		head: HeadOf<Levels["error/server-render.page"]["props"], PathParams<"/error/server-render">>;
	};
	"form/(form).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/form"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["form/(form).page"]["props"], PathParams<"/form">>;
	};
	"guard/(guard).page": {
		ctx: CtxOf<typeof cl4> & { params: PathParams<"/guard"> };
		props: Levels["guard/layout"]["props"] & DataOf<typeof p27.serverLoad>;
		head: HeadOf<Levels["guard/(guard).page"]["props"], PathParams<"/guard">>;
	};
	"guard-links.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/guard-links"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["guard-links.page"]["props"], PathParams<"/guard-links">>;
	};
	"guard/redirected.page": {
		ctx: CtxOf<typeof cl4> & { params: PathParams<"/guard/redirected"> };
		props: Levels["guard/layout"]["props"];
		head: HeadOf<Levels["guard/redirected.page"]["props"], PathParams<"/guard/redirected">>;
	};
	"guard/rewritten.page": {
		ctx: CtxOf<typeof cl4> & { params: PathParams<"/guard/rewritten"> };
		props: Levels["guard/layout"]["props"];
		head: HeadOf<Levels["guard/rewritten.page"]["props"], PathParams<"/guard/rewritten">>;
	};
	"guarded-catch-all/[...path].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/guarded-catch-all{+path}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p31.serverLoad>;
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
	"mutate/(mutate).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/mutate"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["mutate/(mutate).page"]["props"], PathParams<"/mutate">>;
	};
	"mutate/elsewhere/[org].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/mutate/elsewhere/{org}"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["mutate/elsewhere/[org].page"]["props"], PathParams<"/mutate/elsewhere/{org}">>;
	};
	"mutate/[org]/(org).page": {
		ctx: CtxOf<typeof cl6> & { params: PathParams<"/mutate/{org}"> };
		props: Levels["mutate/[org]/layout"]["props"];
		head: HeadOf<Levels["mutate/[org]/(org).page"]["props"], PathParams<"/mutate/{org}">>;
	};
	"nav/(nav).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav"> };
		props: Levels["nav/layout"]["props"];
		head: HeadOf<Levels["nav/(nav).page"]["props"], PathParams<"/nav">>;
	};
	"nav/a.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav/a"> };
		props: Levels["nav/layout"]["props"] & DataOf<typeof p39.serverLoad>;
		head: HeadOf<Levels["nav/a.page"]["props"], PathParams<"/nav/a">>;
	};
	"nav/b.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav/b"> };
		props: Levels["nav/layout"]["props"];
		head: HeadOf<Levels["nav/b.page"]["props"], PathParams<"/nav/b">>;
	};
	"nav/content.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/nav/content"> };
		props: Levels["nav/layout"]["props"];
		head: HeadOf<Levels["nav/content.page"]["props"], PathParams<"/nav/content">>;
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
	"page-params/dashed--[param]--end.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/page-params/dashed/{param}/end"> };
		props: Levels["layout"]["props"] & DataOf<typeof p44.serverLoad>;
		head: HeadOf<Levels["page-params/dashed--[param]--end.page"]["props"], PathParams<"/page-params/dashed/{param}/end">>;
	};
	"page-params/spread/[...rest].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/page-params/spread{+rest}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p45.serverLoad>;
		head: HeadOf<Levels["page-params/spread/[...rest].page"]["props"], PathParams<"/page-params/spread{+rest}">>;
	};
	"page-params/[param].page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/page-params/{param}"> };
		props: Levels["layout"]["props"] & DataOf<typeof p46.serverLoad>;
		head: HeadOf<Levels["page-params/[param].page"]["props"], PathParams<"/page-params/{param}">>;
	};
	"prerendered/(prerendered).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/prerendered"> };
		props: Levels["layout"]["props"] & DataOf<typeof p47.serverLoad>;
		head: HeadOf<Levels["prerendered/(prerendered).page"]["props"], PathParams<"/prerendered">>;
	};
	"query/(query).page": {
		ctx: CtxOf<typeof hl8> & { params: PathParams<"/query"> };
		props: Levels["query/layout"]["props"] & DataOf<typeof p48.serverLoad>;
		head: HeadOf<Levels["query/(query).page"]["props"], PathParams<"/query">>;
	};
	"query/client.page": {
		ctx: CtxOf<typeof hl8> & { params: PathParams<"/query/client"> };
		props: Levels["query/layout"]["props"];
		head: HeadOf<Levels["query/client.page"]["props"], PathParams<"/query/client">>;
	};
	"query/dehydrated.page": {
		ctx: CtxOf<typeof hl8> & { params: PathParams<"/query/dehydrated"> };
		props: Levels["query/layout"]["props"] & DataOf<typeof p50.serverLoad>;
		head: HeadOf<Levels["query/dehydrated.page"]["props"], PathParams<"/query/dehydrated">>;
	};
	"redirect/links.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/redirect/links"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["redirect/links.page"]["props"], PathParams<"/redirect/links">>;
	};
	"redirect/shallow.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/redirect/shallow"> };
		props: Levels["layout"]["props"] & DataOf<typeof p52.serverLoad>;
		head: HeadOf<Levels["redirect/shallow.page"]["props"], PathParams<"/redirect/shallow">>;
	};
	"redirect/target.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/redirect/target"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["redirect/target.page"]["props"], PathParams<"/redirect/target">>;
	};
	"refetch/(refetch).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/refetch"> };
		props: Levels["layout"]["props"] & DataOf<typeof p54.serverLoad>;
		head: HeadOf<Levels["refetch/(refetch).page"]["props"], PathParams<"/refetch">>;
	};
	"request-context/(request-context).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/request-context"> };
		props: Levels["layout"]["props"] & DataOf<typeof p55.serverLoad>;
		head: HeadOf<Levels["request-context/(request-context).page"]["props"], PathParams<"/request-context">>;
	};
	"request-context/elsewhere.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/request-context/elsewhere"> };
		props: Levels["layout"]["props"];
		head: HeadOf<Levels["request-context/elsewhere.page"]["props"], PathParams<"/request-context/elsewhere">>;
	};
	"session/(session).page": {
		ctx: CtxOf<typeof cl9> & { params: PathParams<"/session"> };
		props: Levels["session/layout"]["props"] & DataOf<typeof p57.serverLoad>;
		head: HeadOf<Levels["session/(session).page"]["props"], PathParams<"/session">>;
	};
	"sides/(sides).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/sides"> };
		props: Levels["layout"]["props"] & DataOf<typeof p58.serverLoad>;
		head: HeadOf<Levels["sides/(sides).page"]["props"], PathParams<"/sides">>;
	};
	"status/(status).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/status"> };
		props: Levels["layout"]["props"] & DataOf<typeof p59.serverLoad>;
		head: HeadOf<Levels["status/(status).page"]["props"], PathParams<"/status">>;
	};
	"stored/(stored).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stored"> };
		props: Levels["stored/layout"]["props"] & (DataOf<typeof p60.serverLoad> | DataOf<typeof p60.clientLoad>);
		client: ClientLoadContext<PathParams<"/stored">, DataOf<typeof p60.serverLoad>, DataOf<typeof l10.clientBeforeLoad>>;
		head: HeadOf<Levels["stored/(stored).page"]["props"], PathParams<"/stored">>;
	};
	"stored/cached.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stored/cached"> };
		props: Levels["stored/layout"]["props"] & (DataOf<typeof p61.serverLoad> | DataOf<typeof p61.clientLoad>);
		client: ClientLoadContext<PathParams<"/stored/cached">, DataOf<typeof p61.serverLoad>, DataOf<typeof l10.clientBeforeLoad>>;
		head: HeadOf<Levels["stored/cached.page"]["props"], PathParams<"/stored/cached">>;
	};
	"stored/plain.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stored/plain"> };
		props: Levels["stored/layout"]["props"] & DataOf<typeof p62.serverLoad>;
		head: HeadOf<Levels["stored/plain.page"]["props"], PathParams<"/stored/plain">>;
	};
	"stored/same.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stored/same"> };
		props: Levels["stored/layout"]["props"] & (DataOf<typeof p63.serverLoad> | DataOf<typeof p63.clientLoad>);
		client: ClientLoadContext<PathParams<"/stored/same">, DataOf<typeof p63.serverLoad>, DataOf<typeof l10.clientBeforeLoad>>;
		head: HeadOf<Levels["stored/same.page"]["props"], PathParams<"/stored/same">>;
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
		props: Levels["layout"]["props"] & DataOf<typeof p67.serverLoad>;
		head: HeadOf<Levels["stream/slow.page"]["props"], PathParams<"/stream/slow">>;
	};
	"stream/whole.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/stream/whole"> };
		props: Levels["layout"]["props"] & DataOf<typeof p68.serverLoad>;
		head: HeadOf<Levels["stream/whole.page"]["props"], PathParams<"/stream/whole">>;
	};
	"theme/(theme).page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/theme"> };
		props: Levels["theme/layout"]["props"];
		head: HeadOf<Levels["theme/(theme).page"]["props"], PathParams<"/theme">>;
	};
	"theme/client.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/theme/client"> };
		props: Levels["theme/layout"]["props"];
		head: HeadOf<Levels["theme/client.page"]["props"], PathParams<"/theme/client">>;
	};
	"theme/loaded.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/theme/loaded"> };
		props: Levels["theme/layout"]["props"];
		head: HeadOf<Levels["theme/loaded.page"]["props"], PathParams<"/theme/loaded">>;
	};
	"theme/other.page": {
		ctx: CtxOf<typeof base> & { params: PathParams<"/theme/other"> };
		props: Levels["theme/layout"]["props"];
		head: HeadOf<Levels["theme/other.page"]["props"], PathParams<"/theme/other">>;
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
		props: Levels["layout"]["props"] & DataOf<typeof p75.serverLoad>;
		head: HeadOf<Levels["[...notFound].page"]["props"], PathParams<"{+notFound}">>;
	};
}

// The server forms, for the pages that a form can be sent to them
// from: those under the layouts above the module of a server form.
const f0 = forms(
	{
		// `signIn` of src/sign-in.ts
		"339a562a20": () => import("./sign-in.ts"),
	},
	{ "339a562a20": 1 },
);
const f1 = forms(
	{
		// `feedback` of src/routes/client/form.page.tsx
		"1318bb420f": () => import("./routes/client/form.page.tsx"),
		// `signIn` of src/sign-in.ts
		"339a562a20": () => import("./sign-in.ts"),
	},
	{ "339a562a20": 1 },
);
const f2 = forms(
	{
		// `feedback` of src/routes/form/(form).page.tsx
		"487749903a": () => import("./routes/form/(form).page.tsx"),
		// `signIn` of src/sign-in.ts
		"339a562a20": () => import("./sign-in.ts"),
	},
	{ "339a562a20": 1 },
);

/**
 * The routes of the pages, for the server, and those of the functions
 * that the browser calls, each behind the layouts above its module.
 */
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
			pattern: "/404/deep/found",
			id: 1,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/404/deep/found.page.tsx"),
			assets: [entry, al0, ap1],
			data: false,
			forms: f0,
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
			forms: f0,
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
			forms: f0,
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
			forms: f0,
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
			forms: f0,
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
			forms: f0,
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
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/client",
			id: 8,
			renderer: r0,
			layouts: [l0, l1],
			page: () => import("./routes/client/(client).page.tsx"),
			assets: [entry, al0, al1, ap8],
			data: false,
			mode: "client",
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/client/data",
			id: 9,
			renderer: r0,
			layouts: [l0, l1],
			page: () => import("./routes/client/data.page.tsx"),
			assets: [entry, al0, al1, ap9],
			mode: "client",
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/client/form",
			id: 10,
			renderer: r0,
			layouts: [l0, l1],
			page: () => import("./routes/client/form.page.tsx"),
			assets: [entry, al0, al1, ap10],
			data: false,
			mode: "client",
			forms: f1,
		}),
	)
	.use(
		page({
			pattern: "/client/loaded",
			id: 11,
			renderer: r0,
			layouts: [l0, l1],
			page: () => import("./routes/client/loaded/(loaded).page.tsx"),
			assets: [entry, al0, al1, ap11],
			mode: "client",
			load: true,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/client/loaded/stored",
			id: 12,
			renderer: r0,
			layouts: [l0, l1],
			page: () => import("./routes/client/loaded/stored.page.tsx"),
			assets: [entry, al0, al1, ap12],
			mode: "client",
			load: true,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/client/stored",
			id: 13,
			renderer: r0,
			layouts: [l0, l1],
			page: () => import("./routes/client/stored.page.tsx"),
			assets: [entry, al0, al1, ap13],
			data: false,
			mode: "client",
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/conditional",
			id: 14,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/conditional/(member)/(home).page.tsx"),
			assets: [entry, al0, ap14],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/conditional",
			id: 15,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/conditional/(visitor)/(home).page.tsx"),
			assets: [entry, al0, ap15],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/conditional/back",
			id: 16,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/conditional/(member)/back.page.tsx"),
			assets: [entry, al0, ap16],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/conditional/back",
			id: 17,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/conditional/(visitor)/back.page.tsx"),
			assets: [entry, al0, ap17],
			mode: "client",
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/conditional/shell",
			id: 18,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/conditional/(member)/shell.page.tsx"),
			assets: [entry, al0, ap18],
			mode: "client",
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/conditional/shell",
			id: 19,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/conditional/(visitor)/shell.page.tsx"),
			assets: [entry, al0, ap19],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/css",
			id: 20,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/css/(css).page.tsx"),
			assets: [entry, al0, ap20],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/custom",
			id: 21,
			renderer: r0,
			layouts: [l2, l3],
			page: () => import("./custom-routes/custom-page.tsx"),
			assets: [entry, al2, al3, ap21],
		}),
	)
	.use(
		page({
			pattern: "/error",
			id: 22,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/(error).page.tsx"),
			assets: [entry, al0, ap22],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/error/intro",
			id: 23,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/intro.page.tsx"),
			assets: [entry, al0, ap23],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/error/render",
			id: 24,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/render.page.tsx"),
			assets: [entry, al0, ap24],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/error/server-render",
			id: 25,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/error/server-render.page.tsx"),
			assets: [entry, al0, ap25],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/form",
			id: 26,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/form/(form).page.tsx"),
			assets: [entry, al0, ap26],
			data: false,
			forms: f2,
		}),
	)
	.use(
		page({
			pattern: "/guard",
			id: 27,
			renderer: r0,
			layouts: [l0, l4],
			page: () => import("./routes/guard/(guard).page.tsx"),
			chain: cl4,
			assets: [entry, al0, al4, ap27],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/guard-links",
			id: 28,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/guard-links.page.tsx"),
			assets: [entry, al0, ap28],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/guard/redirected",
			id: 29,
			renderer: r0,
			layouts: [l0, l4],
			page: () => import("./routes/guard/redirected.page.tsx"),
			chain: cl4,
			assets: [entry, al0, al4, ap29],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/guard/rewritten",
			id: 30,
			renderer: r0,
			layouts: [l0, l4],
			page: () => import("./routes/guard/rewritten.page.tsx"),
			chain: cl4,
			assets: [entry, al0, al4, ap30],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/guarded-catch-all{+path}",
			id: 31,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/guarded-catch-all/[...path].page.tsx"),
			assets: [entry, al0, ap31],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/hash-anchor",
			id: 32,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/hash-anchor/(hash-anchor).page.tsx"),
			assets: [entry, al0, ap32],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/head",
			id: 33,
			renderer: r0,
			layouts: [l0, l5],
			page: () => import("./routes/head/(head).page.tsx"),
			assets: [entry, al0, al5, ap33],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/head/elsewhere",
			id: 34,
			renderer: r0,
			layouts: [l0, l5],
			page: () => import("./routes/head/elsewhere.page.tsx"),
			assets: [entry, al0, al5, ap34],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/mutate",
			id: 35,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/mutate/(mutate).page.tsx"),
			assets: [entry, al0, ap35],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/mutate/elsewhere/{org}",
			id: 36,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/mutate/elsewhere/[org].page.tsx"),
			assets: [entry, al0, ap36],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/mutate/{org}",
			id: 37,
			renderer: r0,
			layouts: [l0, l6],
			page: () => import("./routes/mutate/[org]/(org).page.tsx"),
			chain: cl6,
			assets: [entry, al0, al6, ap37],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/nav",
			id: 38,
			renderer: r0,
			layouts: [l0, l7],
			page: () => import("./routes/nav/(nav).page.tsx"),
			assets: [entry, al0, al7, ap38],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/nav/a",
			id: 39,
			renderer: r0,
			layouts: [l0, l7],
			page: () => import("./routes/nav/a.page.tsx"),
			assets: [entry, al0, al7, ap39],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/nav/b",
			id: 40,
			renderer: r0,
			layouts: [l0, l7],
			page: () => import("./routes/nav/b.page.tsx"),
			assets: [entry, al0, al7, ap40],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/nav/content",
			id: 41,
			renderer: r0,
			layouts: [l0, l7],
			page: () => import("./routes/nav/content.page.tsx"),
			assets: [entry, al0, al7, ap41],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/new-layout",
			id: 42,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/new-layout/(new-layout).page.tsx"),
			assets: [entry, al0, ap42],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/non-ascii/😀",
			id: 43,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/non-ascii/😀.page.tsx"),
			assets: [entry, al0, ap43],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/page-params/dashed/{param}/end",
			id: 44,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/page-params/dashed--[param]--end.page.tsx"),
			assets: [entry, al0, ap44],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/page-params/spread{+rest}",
			id: 45,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/page-params/spread/[...rest].page.tsx"),
			assets: [entry, al0, ap45],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/page-params/{param}",
			id: 46,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/page-params/[param].page.tsx"),
			assets: [entry, al0, ap46],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/prerendered",
			id: 47,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/prerendered/(prerendered).page.tsx"),
			assets: [entry, al0, ap47],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/query",
			id: 48,
			renderer: r0,
			layouts: [l0, l8],
			page: () => import("./routes/query/(query).page.tsx"),
			chain: hl8,
			assets: [entry, al0, al8, ap48],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/query/client",
			id: 49,
			renderer: r0,
			layouts: [l0, l8],
			page: () => import("./routes/query/client.page.tsx"),
			chain: hl8,
			assets: [entry, al0, al8, ap49],
			mode: "client",
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/query/dehydrated",
			id: 50,
			renderer: r0,
			layouts: [l0, l8],
			page: () => import("./routes/query/dehydrated.page.tsx"),
			chain: hl8,
			assets: [entry, al0, al8, ap50],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/redirect/links",
			id: 51,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/redirect/links.page.tsx"),
			assets: [entry, al0, ap51],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/redirect/shallow",
			id: 52,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/redirect/shallow.page.tsx"),
			assets: [entry, al0, ap52],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/redirect/target",
			id: 53,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/redirect/target.page.tsx"),
			assets: [entry, al0, ap53],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/refetch",
			id: 54,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/refetch/(refetch).page.tsx"),
			assets: [entry, al0, ap54],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/request-context",
			id: 55,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/request-context/(request-context).page.tsx"),
			assets: [entry, al0, ap55],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/request-context/elsewhere",
			id: 56,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/request-context/elsewhere.page.tsx"),
			assets: [entry, al0, ap56],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/session",
			id: 57,
			renderer: r0,
			layouts: [l0, l9],
			page: () => import("./routes/session/(session).page.tsx"),
			chain: cl9,
			assets: [entry, al0, al9, ap57],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/sides",
			id: 58,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/sides/(sides).page.tsx"),
			assets: [entry, al0, ap58],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/status",
			id: 59,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/status/(status).page.tsx"),
			assets: [entry, al0, ap59],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stored",
			id: 60,
			renderer: r0,
			layouts: [l0, l10],
			page: () => import("./routes/stored/(stored).page.tsx"),
			assets: [entry, al0, al10, ap60],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stored/cached",
			id: 61,
			renderer: r0,
			layouts: [l0, l10],
			page: () => import("./routes/stored/cached.page.tsx"),
			assets: [entry, al0, al10, ap61],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stored/plain",
			id: 62,
			renderer: r0,
			layouts: [l0, l10],
			page: () => import("./routes/stored/plain.page.tsx"),
			assets: [entry, al0, al10, ap62],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stored/same",
			id: 63,
			renderer: r0,
			layouts: [l0, l10],
			page: () => import("./routes/stored/same.page.tsx"),
			assets: [entry, al0, al10, ap63],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stream",
			id: 64,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/(stream).page.tsx"),
			assets: [entry, al0, ap64],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stream/broken",
			id: 65,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/broken.page.tsx"),
			assets: [entry, al0, ap65],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stream/broken-whole",
			id: 66,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/broken-whole.page.tsx"),
			assets: [entry, al0, ap66],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stream/slow",
			id: 67,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/slow.page.tsx"),
			assets: [entry, al0, ap67],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/stream/whole",
			id: 68,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/stream/whole.page.tsx"),
			assets: [entry, al0, ap68],
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/theme",
			id: 69,
			renderer: r0,
			layouts: [l0, l11],
			page: () => import("./routes/theme/(theme).page.tsx"),
			assets: [entry, al0, al11, ap69],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/theme/client",
			id: 70,
			renderer: r0,
			layouts: [l0, l11],
			page: () => import("./routes/theme/client.page.tsx"),
			assets: [entry, al0, al11, ap70],
			data: false,
			mode: "client",
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/theme/loaded",
			id: 71,
			renderer: r0,
			layouts: [l0, l11],
			page: () => import("./routes/theme/loaded.page.tsx"),
			assets: [entry, al0, al11, ap71],
			data: false,
			mode: "client",
			load: true,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/theme/other",
			id: 72,
			renderer: r0,
			layouts: [l0, l11],
			page: () => import("./routes/theme/other.page.tsx"),
			assets: [entry, al0, al11, ap72],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/title",
			id: 73,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/title.page.tsx"),
			assets: [entry, al0, ap73],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "/use-id",
			id: 74,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/use-id/(use-id).page.tsx"),
			assets: [entry, al0, ap74],
			data: false,
			forms: f0,
		}),
	)
	.use(
		page({
			pattern: "{+notFound}",
			id: 75,
			renderer: r0,
			layouts: [l0],
			page: () => import("./routes/[...notFound].page.tsx"),
			assets: [entry, al0, ap75],
			forms: f0,
		}),
	)
	.use(
		mutations({
			prefix: "/",
			load: {
				// `add` of src/mutations.ts
				"b89ff868ae": () => import("./mutations.ts"),
				// `decline` of src/mutations.ts
				"876db24094": () => import("./mutations.ts"),
				// `leave` of src/mutations.ts
				"9ea0dd3768": () => import("./mutations.ts"),
			},
		}),
	)
	.use(
		queries({
			prefix: "/",
			load: {
				// `shout` of src/queries.ts
				"383bdc68a5": () => import("./queries.ts"),
				// `motto` of src/queries.ts
				"a27890898a": () => import("./queries.ts"),
				// `askLength` of src/routes/sides/word.server.ts
				"89c77d948e": () => import("./routes/sides/word.server.ts"),
			},
		}),
	)
	.use(
		mutations({
			prefix: "/mutate/{org}",
			chain: cl6,
			load: {
				// `rename` of src/routes/mutate/[org]/rename.ts
				"fc238f8dfd": () => import("./routes/mutate/[org]/rename.ts"),
			},
		}),
	)
	.use(
		queries({
			prefix: "/mutate/{org}",
			chain: cl6,
			load: {
				// `role` of src/routes/mutate/[org]/role.ts
				"d4a02e702f": () => import("./routes/mutate/[org]/role.ts"),
			},
		}),
	)
	.use(
		queries({
			prefix: "/query",
			chain: hl8,
			load: {
				// `notes` of src/routes/query/notes.ts
				"58b7b6d797": () => import("./routes/query/notes.ts"),
				// `found` of src/routes/query/notes.ts
				"b82ef12cfe": () => import("./routes/query/notes.ts"),
			},
		}),
	)
	.use(
		mutations({
			prefix: "/query",
			chain: hl8,
			load: {
				// `addNote` of src/routes/query/notes.ts
				"f59f07f8df": () => import("./routes/query/notes.ts"),
				// `clearNotes` of src/routes/query/notes.ts
				"4922f45f8a": () => import("./routes/query/notes.ts"),
			},
		}),
	)
	.use(
		mutations({
			prefix: "/session",
			chain: cl9,
			load: {
				// `touch` of src/routes/session/touch.ts
				"b8d4999110": () => import("./routes/session/touch.ts"),
			},
		}),
	);
