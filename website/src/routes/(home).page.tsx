import { markup, type MarkupHandle } from "@bartokjs/pages";
import { Link, Markup } from "@bartokjs/preact";
import type { ComponentChildren } from "preact";
import { act, hide, point } from "../actions.ts";
import { CopyButton } from "../copy.tsx";
import { ORIGIN, REPOSITORY } from "../doc-paths.ts";
import { sampleOf } from "../docs.server.ts";
import { Hat } from "../logo.tsx";
import type { Levels } from "../routes.gen.ts";
import "./home.css";

type Level = Levels["(home).page"];

const TOUR = "packages/bartokjs/docs/in-five-minutes.md";
const AGENT = "packages/bartokjs/docs/starting-with-a-coding-agent.md";

// The site's name as structured data (JSON-LD), which a search engine shows
// above a result in the place of the domain.
export const head: Level["head"] = {
	elements: [
		{
			tagName: "script",
			key: "structured-data",
			type: "application/ld+json",
			textContent: JSON.stringify({
				"@context": "https://schema.org",
				"@type": "WebSite",
				name: "Bartok",
				alternateName: "bartokjs",
				url: `${ORIGIN}/`,
			}),
		},
	],
};

// The page's code is the documentation's own: each sample is a block of a
// Markdown file, read and highlighted here.
export async function serverLoad() {
	const [app, hooks, client, server, worker, lambda, page, prompt] =
		await Promise.all([
			sample("readme.md"),
			sample(TOUR, "2. Hooks put typed values in the context"),
			sample(TOUR, "4. The client knows every response"),
			sample("packages/bartokjs/docs/server.md"),
			sample("packages/bartokjs/docs/cloudflare-workers.md"),
			sample("packages/bartokjs/docs/aws-lambda.md"),
			sample("packages/pages/readme.md"),
			// The prompt for a coding agent, which is that page's first block.
			sampleOf(AGENT),
		]);

	return {
		app,
		hooks,
		client,
		server,
		worker,
		lambda,
		page,
		// One line here: the page's block is broken to fit a block of code.
		prompt: prompt.text.trim().replaceAll("\n", " "),
	};
}

async function sample(file: string, under?: string): Promise<SampleData> {
	const { name, html } = await sampleOf(file, under);
	return { name, code: markup(html) };
}

const PLATFORMS = [
	{ name: "Node, Bun, and Deno", href: "/docs/server" },
	{ name: "Cloudflare Workers", href: "/docs/cloudflare-workers" },
	{ name: "AWS Lambda", href: "/docs/aws-lambda" },
	{ name: "Fastly Compute", href: "/docs/fastly-compute" },
	{ name: "Vercel", href: "/docs/vercel" },
	{ name: "Netlify", href: "/docs/netlify" },
	{ name: "Google Cloud Run", href: "/docs/google-cloud-run" },
	{ name: "Azure Functions", href: "/docs/azure-functions" },
	{ name: "Express", href: "/docs/reference/adapters#express-and-connect" },
];

// What Bartok Pages has, under its band.
const PAGES = [
	[
		"First-class Preact support",
		"The UI library is a renderer's package. There's one for React and one for Preact, with the same hooks and the same link component. This site is rendered with Preact.",
	],
	[
		"A small client",
		"This page loads about 29 kB of JavaScript, gzipped. That includes Preact, the router, and the page's own code.",
	],
	[
		"HTML that's sent once",
		"Rendered Markdown or an article from a CMS is in the document's HTML, and not in the page's data again. This site's documentation is sent that way.",
	],
	[
		"A rendering mode for each page",
		"Server-rendered and hydrated, client-rendered, or prerendered when the app is built. An app can also be a single-page app with no server.",
	],
	[
		"Server functions",
		"Forms that work without JavaScript, mutations that the browser calls with a value, and queries.",
	],
	[
		"Bartok's hooks as guards",
		"A layout's hooks are a Bartok chain, so a Bartok plugin works for pages the same way it works for an API.",
	],
] as const;

const BATTERIES = [
	{ name: "Cookies", entry: "bartokjs/cookie", page: "cookies" },
	{ name: "Sessions", entry: "bartokjs/session", page: "sessions" },
	{ name: "CORS", entry: "bartokjs/cors", page: "cors" },
	{ name: "CSRF protection", entry: "bartokjs/csrf", page: "csrf" },
	{ name: "Static files", entry: "bartokjs/static", page: "files" },
	{ name: "Forms and uploads", entry: "bartokjs/forms", page: "forms" },
	{
		name: "Server-sent events",
		entry: "bartokjs/sse",
		page: "server-sent-events",
	},
	{ name: "WebSockets", entry: "@bartokjs/ws", page: "websockets" },
	{ name: "A cache", entry: "bartokjs/cache", page: "cache" },
	{ name: "Compression", entry: "bartokjs/compress", page: "compress" },
	{ name: "Rate limits", entry: "bartokjs/rate-limit", page: "rate-limit" },
	{ name: "Request logs", entry: "bartokjs/log", page: "request-log" },
	{ name: "Tracing", entry: "bartokjs/tracing", page: "tracing" },
];

const DOCS = [
	{
		title: "Bartok in five minutes",
		href: "/docs/in-five-minutes",
		text: "A short tour of routes, hooks, guards, and the typed client.",
	},
	{
		title: "The guide",
		href: "/docs",
		text: "One concept at a time, each chapter starting from what you know from Express, Fastify, Hono, or Elysia.",
	},
	{
		title: "What's it called in Bartok?",
		href: "/docs/whats-it-called-in-bartok",
		text: "The names you know from other frameworks, and what to look for here.",
	},
	{
		title: "Recipes",
		href: "/docs#recipes",
		text: "Single tasks: mounting a Fetch handler, serving a single-page app, moving from Express a route at a time.",
	},
	{
		title: "Deploying",
		href: "/docs/deploying",
		text: "A page for each platform.",
	},
	{
		title: "The reference",
		href: "/docs/reference",
		text: "Every function, every option, and every caveat.",
	},
];

export default function HomePage(props: Level["props"]) {
	return (
		<main class="home">
			<section class="hero">
				<div class="wrap split">
					<div>
						<Hat />
						<h1>
							A great composer — of <span>type-safe</span> servers
						</h1>
						<p class="lead">
							Bartok is a server framework for JavaScript and TypeScript.
							It&apos;s type-safe, secure by default, performant, runtime- and
							platform-agnostic, and batteries-included.
						</p>
						<p class="actions">
							<Link class="button" href="/docs/in-five-minutes">
								Bartok in five minutes
							</Link>
							<Link class="button quiet" href="/docs/guide/getting-started">
								Getting started
							</Link>
						</p>
					</div>
					<Sample sample={props.app} name="app.ts" />
				</div>
				<svg
					class="waves"
					viewBox="0 0 1440 110"
					preserveAspectRatio="none"
					aria-hidden="true"
				>
					<path
						opacity="0.3"
						d="M0 30C200 70 380 96 600 70S940 10 1160 34S1360 84 1440 66V110H0Z"
					/>
					<path d="M0 62C180 20 330 18 520 46S860 100 1080 62S1320 8 1440 40V110H0Z" />
				</svg>
			</section>

			<Band title="Type-safe" sample={props.hooks} name="app.ts">
				<p>
					The type of an app has the parameters of every route, what each hook
					adds to the context, and every response that a route can return, with
					its status. A handler only sees what the hooks before it added.
				</p>
				<p>
					After <code>derive(&quot;user&quot;, …)</code>, every later hook and
					handler has <code>ctx.user</code>, with the type that the function
					returns. Nothing is generated, and there&apos;s no global type to
					declare.
				</p>
				<p>
					See{" "}
					<Link href="/docs/guide/context-and-types">Context and types</Link>{" "}
					for the details.
				</p>
			</Band>

			<Band
				title="The client knows every response"
				sample={props.client}
				name="client.ts"
				flip
			>
				<p>
					An error that you expect is a response that you return. So a
					route&apos;s type has all of its responses, and a client can be typed
					by the app.
				</p>
				<p>
					A request that doesn&apos;t fit the route doesn&apos;t compile. You
					check the <code>status</code>, and the <code>body</code> has the type
					that goes with it. <code>import type</code> brings in the app&apos;s
					type and none of its code.
				</p>
				<p>
					See <Link href="/docs/guide/the-typed-client">The typed client</Link>{" "}
					for the details.
				</p>
			</Band>

			<Band
				title="Secure by default"
				figure={
					<ul class="checks">
						<li>
							A body has a size limit, and its content type is checked before
							it&apos;s parsed.
						</li>
						<li>
							Keys like <code>__proto__</code> are dropped from JSON bodies.
						</li>
						<li>
							Cookies are <code>HttpOnly</code>, <code>Secure</code>, and{" "}
							<code>SameSite=Lax</code> unless you say otherwise.
						</li>
						<li>
							A 500 doesn&apos;t leak the error&apos;s details to the client.
						</li>
						<li>
							A proxy&apos;s headers aren&apos;t trusted until you configure the
							trusted proxies.
						</li>
					</ul>
				}
			>
				<p>
					These are the defaults, and you get them without setting anything.
				</p>
				<p>
					CORS, CSRF protection, security headers, and rate limits come with the
					package.
				</p>
				<p>
					See{" "}
					<Link href="/docs/guide/security#what-you-already-have">
						Security
					</Link>{" "}
					for the list.
				</p>
			</Band>

			<section class="band">
				<div class="wrap split figure-first">
					<div>
						<h2>Performant</h2>
						<p>
							Under realistic load, Bartok performs as well as or better than
							the fastest frameworks on Node and Bun, in both throughput and
							memory usage.
						</p>
						<p>
							For even more throughput on Node, the same app can run on{" "}
							<a href={`${REPOSITORY}/tree/main/packages/uwebsockets`}>
								uWebSockets.js
							</a>
							.
						</p>
						<p>
							See{" "}
							<a href={`${REPOSITORY}/blob/main/tests/realworld/results.md`}>
								Results under load
							</a>{" "}
							for the numbers, how they were measured, and their limits.
						</p>
					</div>
					<div>
						<p>
							The hooks of each route are put together once, when the app
							starts, so a request only pays for what its route uses.
						</p>
						<p>
							The request and response objects are thin wrappers around the
							platform&apos;s own APIs.
						</p>
					</div>
				</div>
			</section>

			<Band
				title="The same app runs everywhere"
				figure={
					<div class="stack">
						<Sample sample={props.server} />
						<Sample sample={props.worker} />
						<Sample sample={props.lambda} />
					</div>
				}
			>
				<p>
					The same app runs on Node, Bun, and Deno, on Cloudflare Workers, AWS
					Lambda, Fastly Compute, Vercel, and Netlify, on uWebSockets.js, and
					inside an Express app. Only the entry file differs.
				</p>
				<ul class="chips">
					{PLATFORMS.map((platform) => (
						<li key={platform.href}>
							<Link href={platform.href}>{platform.name}</Link>
						</li>
					))}
					<li>
						<a href={`${REPOSITORY}/tree/main/packages/uwebsockets`}>
							uWebSockets.js
						</a>
					</li>
				</ul>
				<p>
					See <Link href="/docs/deploying">Deploying</Link> for a page on each
					platform.
				</p>
			</Band>

			<Band
				title="Batteries-included"
				flip
				figure={
					<ul class="tiles">
						{BATTERIES.map((battery) => (
							<li key={battery.page}>
								<Link href={`/docs/reference/${battery.page}`}>
									<strong>{battery.name}</strong>
									<code>{battery.entry}</code>
								</Link>
							</li>
						))}
					</ul>
				}
			>
				<p>
					Cookies and sessions, CORS and CSRF, static files and uploads,
					server-sent events and WebSockets, a cache, compression, rate limits,
					request logs, and tracing all come with it.
				</p>
				<p>
					Each has an entry of its own, such as <code>bartokjs/cors</code>, so a
					program only loads what it uses.
				</p>
				<p>
					See <Link href="/docs/reference">the reference</Link> for every
					function and every option.
				</p>
			</Band>

			<section class="band dark">
				<div class="wrap split">
					<div>
						<h2>Bartok Pages</h2>
						<p>
							Bartok Pages is a metaframework (think Next.js, React Router, or
							TanStack Start) built on top of Bartok and Vite: file-based pages
							with layouts, data from the server, server functions, and
							client-side navigation, with React or Preact.
						</p>
						<p>
							A page is a file in <code>src/routes</code>. It loads its data on
							the server, and its component receives the data as typed props.
						</p>
						<p>It&apos;s a preliminary version. This site is built with it.</p>
						<p class="actions">
							<Link class="button" href="/docs/pages">
								Bartok Pages
							</Link>
							<Link class="button quiet" href="/docs/pages/setup">
								Setup
							</Link>
						</p>
					</div>
					<Sample sample={props.page} />
				</div>
				<div class="wrap">
					<ul class="points">
						{PAGES.map(([title, text]) => (
							<li key={title}>
								<strong>{title}</strong>
								{text}
							</li>
						))}
					</ul>
				</div>
			</section>

			<section class="start">
				<div class="wrap">
					<h2>Getting started</h2>
					<pre class="install">
						<code>npm install bartokjs</code>
					</pre>
					<p>
						Bartok runs on Node 22, 24, and 26, on Bun from 1.5 on, and on Deno.
						This is an early version: Until we hit 1.0, expect breaking changes,
						missing features, and bugs.
					</p>
					<h3>With a coding agent</h3>
					<p>
						Bartok is newer than what a coding agent learned from. Give your
						agent this prompt, and it starts the project from an example and
						reads the docs first:
					</p>
					<div class="prompt">
						<p>{props.prompt}</p>
						<CopyButton class="button" text={props.prompt}>
							Copy the prompt
						</CopyButton>
					</div>
					<p>
						See{" "}
						<Link href="/docs/starting-with-a-coding-agent">
							Starting a project with a coding agent
						</Link>{" "}
						for what the agent reads.
					</p>
					<ul class="cards">
						{DOCS.map((doc) => (
							<li key={doc.href}>
								<Link href={doc.href}>
									<strong>{doc.title}</strong>
									<span>{doc.text}</span>
								</Link>
							</li>
						))}
					</ul>
				</div>
			</section>
		</main>
	);
}

interface SampleData {
	name: string | undefined;
	code: MarkupHandle;
}

/** A block of the documentation's code, on a card with its file's name. */
function Sample(props: { sample: SampleData; name?: string }) {
	const name = props.sample.name ?? props.name;

	return (
		<figure class="sample">
			{name !== undefined && <figcaption>{name}</figcaption>}
			<Markup
				value={props.sample.code}
				onClick={act}
				onMouseOver={point}
				onMouseLeave={hide}
			/>
		</figure>
	);
}

/** A section with text on one side and a sample or a figure on the other. */
function Band(props: {
	title: string;
	sample?: SampleData;
	name?: string;
	figure?: ComponentChildren;
	flip?: boolean;
	children: ComponentChildren;
}) {
	return (
		<section class="band">
			<div class={props.flip ? "wrap split flip" : "wrap split"}>
				<div>
					<h2>{props.title}</h2>
					{props.children}
				</div>
				{props.sample ? (
					<Sample sample={props.sample} name={props.name} />
				) : (
					props.figure
				)}
			</div>
		</section>
	);
}
