import { describe, expect, test } from "vitest";
import {
	createHead,
	keyOf,
	mergeHead,
	renderHead,
	type HeadHost,
	type HeadProps,
	type Tag,
} from "./head.ts";

const END = `<meta name="bartok-pages-head-end" content="">`;
const DEFAULTS =
	`<meta charset="utf-8">` +
	`<meta name="viewport" content="width=device-width, initial-scale=1">`;

// The head's tags as they are written, without the mark.
function written(...calls: HeadProps[]): string {
	const { tags } = renderHead(mergeHead(calls));
	expect(tags.endsWith(END)).toBe(true);
	return tags.slice(0, -END.length);
}

describe("the calls, made one head", () => {
	test("a head that nobody says anything of", () => {
		expect(renderHead(mergeHead([]))).toEqual({
			html: "",
			body: "",
			tags: DEFAULTS + END,
		});
	});

	test("the named ones are tags, and a later call is over an earlier one", () => {
		expect(
			written(
				{
					title: "App",
					description: "An app",
					canonical: "https://app.test/",
					"og:title": "App",
					"twitter:card": "summary",
				},
				{ title: "Page", "og:title": "Page" },
			),
		).toBe(
			DEFAULTS +
				`<title>Page</title>` +
				`<meta name="description" content="An app">` +
				`<link rel="canonical" href="https://app.test/">` +
				`<meta property="og:title" content="Page">` +
				`<meta name="twitter:card" content="summary">`,
		);
	});

	test("`null` takes away what an earlier call gave, a default too", () => {
		expect(
			written(
				{ title: "App", description: "An app" },
				{ description: null, viewport: null },
			),
		).toBe(`<meta charset="utf-8"><title>App</title>`);
	});

	test("a meta with a name is one, whoever gives it, and keeps its place", () => {
		expect(
			written(
				{
					elements: [
						{ name: "robots", content: "index" },
						{ name: "author", content: "Ada" },
					],
				},
				{
					description: "First",
					elements: [
						{ name: "robots", content: "noindex" },
						{ name: "description", content: "Second" },
					],
				},
			),
		).toBe(
			DEFAULTS +
				`<meta name="robots" content="noindex">` +
				`<meta name="author" content="Ada">` +
				`<meta name="description" content="Second">`,
		);
	});

	test("tags without a key are all there, and those of one key are one", () => {
		const icon = (href: string, key?: string) =>
			({ tagName: "link", rel: "icon", href, key }) as const;

		expect(
			written(
				{ elements: [icon("/a.png"), icon("/b.png", "icon")] },
				{
					elements: [
						icon("/c.png"),
						icon("/d.svg", "icon"),
						{ property: "og:image", content: "/1.png" },
						{ property: "article:tag", content: "one" },
						{ property: "article:tag", content: "two" },
					],
				},
				{ "og:image": "/2.png" },
			),
		).toBe(
			DEFAULTS +
				`<link rel="icon" href="/a.png">` +
				`<link rel="icon" href="/d.svg">` +
				`<link rel="icon" href="/c.png">` +
				`<meta property="og:image" content="/2.png">` +
				`<meta property="article:tag" content="one">` +
				`<meta property="article:tag" content="two">`,
		);
	});

	test("tags without a key that are written the same are one, where the first was", () => {
		const sheet = {
			tagName: "link",
			rel: "stylesheet",
			href: "/a.css",
		} as const;
		const script = { tagName: "script", textContent: "a()" } as const;

		expect(
			written(
				{ elements: [sheet, script, { tagName: "script", src: "/b.js" }] },
				{
					elements: [
						{ tagName: "script", textContent: "b()" },
						// The same attributes, in another order
						{ tagName: "link", href: "/a.css", rel: "stylesheet" },
						script,
						{ ...sheet, media: "print" },
					],
				},
			),
		).toBe(
			// Scripts are before stylesheets, whatever the calls' order.
			DEFAULTS +
				`<script>a()</script>` +
				`<script src="/b.js"></script>` +
				`<script>b()</script>` +
				`<link rel="stylesheet" href="/a.css">` +
				`<link rel="stylesheet" href="/a.css" media="print">`,
		);
	});

	test("a later tag of a key is the whole tag, not the earlier one with changes", () => {
		expect(
			written(
				{
					elements: [
						{
							tagName: "link",
							rel: "icon",
							type: "image/png",
							href: "/a.png",
							key: "icon",
						},
					],
				},
				{
					elements: [
						{ tagName: "link", rel: "icon", href: "/a.svg", key: "icon" },
					],
				},
			),
		).toBe(DEFAULTS + `<link rel="icon" href="/a.svg">`);
	});

	test("a tag is taken away by its key", () => {
		expect(
			written(
				{
					canonical: "/",
					elements: [
						{ name: "robots", content: "noindex" },
						{ tagName: "style", textContent: "a{}", key: "theme" },
					],
				},
				{
					elements: [
						{ key: "robots", remove: true },
						{ key: "theme", remove: true },
						{ key: "canonical", remove: true },
						{ key: "nothing", remove: true },
					],
				},
			),
		).toBe(DEFAULTS);
	});

	test("the attributes of the document and of its body", () => {
		const head = mergeHead([
			{
				htmlAttributes: { lang: "en", "data-theme": "light", "data-x": 1 },
				bodyAttributes: { "data-a": "a", hidden: true },
			},
			{
				htmlAttributes: { LANG: "tr", "data-theme": undefined, "data-x": null },
				bodyAttributes: { hidden: false, id: 'a"b' },
			},
		]);

		expect(head.html).toEqual({ lang: "tr", "data-theme": "light" });
		expect(renderHead(head)).toMatchObject({
			html: ` lang="tr" data-theme="light"`,
			body: ` data-a="a" id="a&quot;b"`,
		});
	});

	test("the names in the class of the two are those of all calls, and `false` takes one away", () => {
		const head = mergeHead([
			{
				htmlClassNames: { app: true, wide: true, never: false },
				bodyClassNames: { "a  b": true, c: undefined },
				htmlAttributes: { lang: "en" },
			},
			{
				htmlClassNames: { wide: false, page: true, app: undefined },
				bodyClassNames: { b: null, 'd"': true },
			},
			// Said again, it is where it first was.
			{ htmlClassNames: { wide: true } },
		]);

		expect(head.htmlClassNames).toEqual(["app", "wide", "page"]);
		expect(head.bodyClassNames).toEqual(["a", 'd"']);
		expect(renderHead(head)).toMatchObject({
			html: ` class="app wide page" lang="en"`,
			body: ` class="a d&quot;"`,
		});
	});

	test("`class` is not an attribute of the two that the head has", () => {
		const head = mergeHead([
			{
				htmlAttributes: { class: "light", lang: "en" } as never,
				bodyAttributes: { CLASS: "a" } as never,
			},
		]);

		expect(renderHead(head)).toMatchObject({ html: ` lang="en"`, body: "" });
	});

	test("what is no tag of a head is left out", () => {
		expect(
			written({
				elements: [
					{ tagName: "base", href: "/" } as never,
					{ tagName: "div" } as never,
				],
			}),
		).toBe(DEFAULTS);
	});
});

describe("the order of the tags", () => {
	test("what the document is read by, then what is fetched at once, then what can wait", () => {
		const { tags } = mergeHead([
			{
				elements: [
					{ name: "author", content: "Ada" },
					{ tagName: "link", rel: "prefetch", href: "/next" },
					{ tagName: "script", src: "/defer.js", defer: true },
					{ tagName: "script", type: "module", src: "/module.js" },
					{ tagName: "link", rel: "preload", href: "/font", as: "font" },
					{ tagName: "link", rel: "stylesheet", href: "/a.css" },
					{ tagName: "style", textContent: "b{}" },
					{ tagName: "script", src: "/sync.js" },
					{ tagName: "style", textContent: '@import "c.css";' },
					{ tagName: "script", type: "importmap", textContent: "{}" },
					{ tagName: "script", src: "/async.js", async: true },
					{ tagName: "link", rel: "preconnect", href: "https://cdn.test" },
					{ "http-equiv": "Content-Security-Policy", content: "x" },
					{ "http-equiv": "refresh", content: "5" },
					{
						tagName: "script",
						type: "application/ld+json",
						textContent: "{}",
					},
				],
				title: "T",
			},
		]);

		expect(
			tags.map(
				({ name, attributes: a }) =>
					a.charset ??
					a["http-equiv"] ??
					a.name ??
					a.rel ??
					a.src ??
					a.type ??
					name,
			),
		).toEqual([
			"utf-8",
			"Content-Security-Policy",
			"viewport",
			"title",
			"preconnect",
			"/async.js",
			"style",
			"/sync.js",
			"stylesheet",
			"style",
			"preload",
			"importmap",
			"/defer.js",
			"/module.js",
			"prefetch",
			"author",
			"refresh",
			"application/ld+json",
		]);
	});

	test("an import map is before a module that may run at any time", () => {
		const { tags } = mergeHead([
			{
				elements: [
					{ tagName: "script", src: "/sync.js" },
					{ tagName: "script", type: "module", src: "/m.js", async: true },
					{ tagName: "script", type: "importmap", textContent: "{}" },
				],
			},
		]);

		expect(tags.slice(2).map((tag) => tag.attributes.type ?? "")).toEqual([
			"importmap",
			"module",
			"",
		]);
	});
});

describe("a tag as it is written", () => {
	test("text and values cannot end what they are in", () => {
		expect(
			written({
				title: "a < b & </title><script>",
				description: `"quoted" <b>`,
				elements: [
					{
						tagName: "script",
						type: "application/ld+json",
						textContent: `{"a":"</script><!-- x"}`,
					},
					{ tagName: "style", textContent: `a::after{content:"</STYLE>"}` },
				],
			}),
		).toBe(
			DEFAULTS +
				`<title>a &lt; b &amp; &lt;/title&gt;&lt;script&gt;</title>` +
				`<style>a::after{content:"<\\/STYLE>"}</style>` +
				`<meta name="description" content="&quot;quoted&quot; &lt;b&gt;">` +
				`<script type="application/ld+json">{"a":"<\\/script>\\u003c!-- x"}</script>`,
		);

		// It still says the same.
		expect(JSON.parse(`{"a":"<\\/script>\\u003c!-- x"}`)).toEqual({
			a: "</script><!-- x",
		});
	});

	test("an attribute that is `true` is there alone, and one that is `false` is not", () => {
		expect(
			written({
				elements: [
					{ tagName: "script", src: "/a.js", async: true, defer: false },
				],
			}),
		).toBe(DEFAULTS + `<script src="/a.js" async></script>`);
	});

	test("a `noscript` has its tags inside, as its text", () => {
		const { tags } = mergeHead([
			{
				elements: [
					{
						tagName: "noscript",
						children: [
							{ tagName: "link", rel: "stylesheet", href: "/no.css" },
							{ tagName: "style", textContent: "a{}" },
						],
					},
				],
			},
		]);

		expect(tags[2]).toEqual({
			name: "noscript",
			key: undefined,
			attributes: {},
			text: `<link rel="stylesheet" href="/no.css"><style>a{}</style>`,
		});
		expect(
			renderHead({
				html: {},
				body: {},
				htmlClassNames: [],
				bodyClassNames: [],
				tags: tags.slice(2),
			}).tags,
		).toBe(
			`<noscript><link rel="stylesheet" href="/no.css"><style>a{}</style></noscript>` +
				END,
		);
	});
});

describe("the nonce of the document's policy", () => {
	test("is written on a script, a style, and a link to a style sheet or to what is fetched early", () => {
		const head = mergeHead([
			{
				title: "T",
				canonical: "/c",
				elements: [
					{ tagName: "script", textContent: "a()" },
					{ tagName: "script", type: "importmap", textContent: "{}" },
					{ tagName: "style", textContent: "a{}" },
					{ tagName: "link", rel: "stylesheet", href: "/a.css" },
					{ tagName: "link", rel: "ModulePreload", href: "/a.js" },
					{ tagName: "link", rel: "alternate stylesheet", href: "/b.css" },
					{ tagName: "link", rel: "preload", as: "image", href: "/a.png" },
					{ tagName: "link", rel: "prefetch", href: "/next" },
					{
						tagName: "noscript",
						children: [{ tagName: "style", textContent: "b{}" }],
					},
				],
			},
		]);

		expect(renderHead(head, "n1").tags).toBe(
			DEFAULTS +
				`<title>T</title>` +
				`<script nonce="n1">a()</script>` +
				`<style nonce="n1">a{}</style>` +
				`<link rel="stylesheet" href="/a.css" nonce="n1">` +
				`<link rel="preload" as="image" href="/a.png" nonce="n1">` +
				`<script type="importmap" nonce="n1">{}</script>` +
				`<link rel="prefetch" href="/next">` +
				`<link rel="canonical" href="/c">` +
				// By the words of a `rel`, in either case.
				`<link rel="ModulePreload" href="/a.js" nonce="n1">` +
				`<link rel="alternate stylesheet" href="/b.css" nonce="n1">` +
				// What is inside is text here, and has none.
				`<noscript><style>b{}</style></noscript>` +
				END,
		);
		// The head that was merged is as it was: the browser makes the same
		// of the same calls, and knows of no nonce.
		expect(renderHead(head).tags).not.toContain("nonce");
		expect(head.tags.some((tag) => "nonce" in tag.attributes)).toBe(false);
	});

	test("is escaped", () => {
		const head = mergeHead([
			{ elements: [{ tagName: "script", textContent: "a()" }] },
		]);
		expect(renderHead(head, `"><i>&`).tags).toContain(
			`<script nonce="&quot;&gt;&lt;i&gt;&amp;">a()</script>`,
		);
	});
});

// A document's head of these tests: a list of elements, the mark's place
// in it, and what was done to it.
interface FakeElement {
	tag: Tag;
	// Not what the head made or took
	foreign?: boolean;
}

function fakeHost(server: HeadProps[], foreign: number[] = []) {
	const elements: FakeElement[] = mergeHead(server).tags.map((tag) => ({
		// As a document has it: a key that was given is not there.
		tag: { ...tag, key: keyOf(tag.name, tag.attributes) },
	}));
	for (const at of foreign) {
		elements.splice(at, 0, {
			foreign: true,
			tag: { name: "style", key: undefined, attributes: {}, text: "x{}" },
		});
	}

	const done: string[] = [];
	const attributes = { html: {}, body: {} } as Record<
		"html" | "body",
		Record<string, string>
	>;
	// A name that somebody else put there.
	const classNames = { html: ["dark"], body: [] } as Record<
		"html" | "body",
		string[]
	>;
	const label = (element: FakeElement) =>
		element.tag.text ??
		element.tag.attributes.content ??
		element.tag.attributes.href ??
		element.tag.name;

	const host: HeadHost<FakeElement> = {
		read: () => elements.map((element) => ({ tag: element.tag, element })),
		create(tag) {
			done.push(`create ${label({ tag })}`);
			return { tag };
		},
		update(element, from, to) {
			expect(element.tag).toEqual({ ...from, key: element.tag.key });
			expect(to.name).toBe(from.name);
			done.push(`update ${label(element)} to ${label({ tag: to })}`);
			element.tag = to;
		},
		place(element, before) {
			const from = elements.indexOf(element);
			if (from >= 0) {
				elements.splice(from, 1);
				done.push(`move ${label(element)}`);
			}
			elements.splice(
				before ? elements.indexOf(before) : elements.length,
				0,
				element,
			);
		},
		remove(element) {
			done.push(`remove ${label(element)}`);
			elements.splice(elements.indexOf(element), 1);
		},
		attributes(of, set, remove) {
			done.push(`${of} ${JSON.stringify(set)} -${remove.join(",")}`);
			for (const name of remove) delete attributes[of][name];
			Object.assign(attributes[of], set);
		},
		classNames(of, add, remove) {
			done.push(`${of} +${add.join(",")} -${remove.join(",")}`);
			classNames[of] = [
				...classNames[of].filter((name) => !remove.includes(name)),
				...add.filter((name) => !classNames[of].includes(name)),
			];
		},
	};

	return {
		host,
		done,
		attributes,
		classNames,
		// What is in the head, each by what tells it from the others.
		now: () => elements.map(label),
		// What was done since this was last asked.
		did: () => done.splice(0),
	};
}

describe("the head of a document", () => {
	const server: HeadProps[] = [
		{
			title: "App",
			description: "An app",
			htmlAttributes: { lang: "en" },
			elements: [
				{ tagName: "link", rel: "icon", href: "/icon.png", key: "icon" },
				{ tagName: "link", rel: "stylesheet", href: "/theme.css" },
			],
		},
		{ title: "Home" },
	];

	test("takes what the server wrote when the calls say the same, and changes nothing", () => {
		const { host, did, now } = fakeHost(server);
		const head = createHead(host);

		head.show(server);
		expect(did()).toEqual([`html {"lang":"en"} -`]);
		expect(now()).toEqual([
			"meta",
			"width=device-width, initial-scale=1",
			"Home",
			"/theme.css",
			"An app",
			"/icon.png",
		]);

		// Nothing has changed since.
		head.show(server);
		expect(did()).toEqual([]);
	});

	test("the calls of another page are in the document at once", () => {
		const { host, did, now, attributes } = fakeHost(server);
		const head = createHead(host);
		head.show(server);
		did();

		// Another page: the title of a key is the element that was there.
		head.show([
			server[0]!,
			{
				title: "Todo",
				description: null,
				htmlAttributes: { "data-page": "todo" },
				elements: [{ name: "robots", content: "noindex" }],
			},
		]);
		expect(did()).toEqual([
			"remove An app",
			"create noindex",
			"update Home to Todo",
			`html {"data-page":"todo"} -`,
		]);
		expect(now()).toEqual([
			"meta",
			"width=device-width, initial-scale=1",
			"Todo",
			"/theme.css",
			"/icon.png",
			"noindex",
		]);

		// Back: what the page gave is gone with it, the stylesheet has
		// stayed where it is all along.
		head.show([server[0]!]);
		expect(did()).toEqual([
			"remove noindex",
			"create An app",
			"update Todo to App",
			`html {} -data-page`,
		]);
		expect(attributes.html).toEqual({ lang: "en" });
		expect(now()).toEqual([
			"meta",
			"width=device-width, initial-scale=1",
			"App",
			"/theme.css",
			"An app",
			"/icon.png",
		]);
	});

	test("a tag with a key that is given is known again by being the same", () => {
		const { host, did } = fakeHost(server);
		const head = createHead(host);
		head.show(server);
		expect(did()).toEqual([`html {"lang":"en"} -`]);

		head.show([
			{
				...server[0]!,
				elements: [
					{ tagName: "link", rel: "icon", href: "/icon.svg", key: "icon" },
					{ tagName: "link", rel: "stylesheet", href: "/theme.css" },
				],
			},
			server[1]!,
		]);
		expect(did()).toEqual(["update /icon.png to /icon.svg"]);
	});

	test("what is in the head and is not the head's is left where it is", () => {
		// One before all, one among them.
		const { host, did, now } = fakeHost(server, [0, 3]);
		const head = createHead(host);
		head.show([{ title: "Other", elements: [{ name: "a", content: "new" }] }]);

		// What the server wrote and the calls do not say is not known to be
		// the head's either: it stays. Its title is the title, and is
		// changed.
		expect(did()).toEqual(["create new", "update Home to Other"]);
		expect(now()).toEqual([
			"x{}",
			"meta",
			"width=device-width, initial-scale=1",
			"x{}",
			"Other",
			"/theme.css",
			"An app",
			"/icon.png",
			"new",
		]);

		// From then on the head's own are those it took or made.
		head.show([]);
		expect(did()).toEqual(["remove Other", "remove new"]);
		expect(now()).toEqual([
			"x{}",
			"meta",
			"width=device-width, initial-scale=1",
			"x{}",
			"/theme.css",
			"An app",
			"/icon.png",
		]);
	});

	test("a new tag goes where it belongs among those that stay, and none of them moves", () => {
		const { host, did, now } = fakeHost(server);
		const head = createHead(host);
		head.show(server);
		did();

		head.show([
			...server,
			{
				elements: [
					{ tagName: "link", rel: "preconnect", href: "https://cdn.test" },
				],
			},
		]);
		expect(did()).toEqual(["create https://cdn.test"]);
		expect(now().slice(2, 5)).toEqual([
			"Home",
			"https://cdn.test",
			"/theme.css",
		]);
	});

	test("tags that change places are put in their order", () => {
		const style = (href: string, key: string) =>
			({ tagName: "link", rel: "stylesheet", href, key }) as const;
		const { host, did, now } = fakeHost([]);
		const head = createHead(host);
		head.show([{ elements: [style("/a.css", "a"), style("/b.css", "b")] }]);
		expect(did()).toEqual(["create /b.css", "create /a.css"]);
		expect(now().slice(2)).toEqual(["/a.css", "/b.css"]);

		head.show([{ elements: [style("/b.css", "b"), style("/a.css", "a")] }]);
		expect(now().slice(2)).toEqual(["/b.css", "/a.css"]);
		expect(did().filter((what) => !what.startsWith("move"))).toEqual([]);
	});

	test("the names it gave are the names it takes away, and another's stay", () => {
		const { host, did, classNames } = fakeHost([]);
		const head = createHead(host);

		// The server wrote them: adding them again changes nothing there.
		head.show([{ htmlClassNames: { app: true, wide: true } }]);
		expect(did()).toEqual(["html +app,wide -"]);
		expect(classNames.html).toEqual(["dark", "app", "wide"]);

		head.show([
			{ htmlClassNames: { app: true, wide: true } },
			{ htmlClassNames: { wide: false }, bodyClassNames: { page: true } },
		]);
		expect(did()).toEqual(["html + -wide", "body +page -"]);
		expect(classNames.html).toEqual(["dark", "app"]);

		// The same again is nothing to do.
		head.show([
			{ htmlClassNames: { app: true }, bodyClassNames: { page: true } },
		]);
		expect(did()).toEqual([]);

		// A name that is not the head's is not taken away by saying so.
		head.show([{ htmlClassNames: { dark: false } }]);
		expect(did()).toEqual(["html + -app", "body + -page"]);
		expect(classNames.html).toEqual(["dark"]);
	});
});
