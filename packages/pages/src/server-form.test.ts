import { bartok, chain, fail, type StandardSchema } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { parse } from "devalue";
import { h } from "preact";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { useForm, type Component } from "@bartokjs/preact";
import { renderer } from "@bartokjs/preact/server";
import { createClient, type ClientOptions, type Shown } from "./client.ts";
import type { FormResult, ServerForm } from "./form.ts";
import { redirect, refused } from "./outcome.ts";
import { refusal } from "./refusal.ts";
import {
	entering,
	serverBefore,
	page,
	type LayoutModule as AnyLayoutModule,
	type PageModule as AnyPageModule,
	type PageOptions as AnyPageOptions,
} from "./pages.ts";
import { forms, FORMS_EXPORT, serverForm } from "./server-form.ts";

type LayoutModule = AnyLayoutModule<Component>;
type PageModule = AnyPageModule<Component>;
type PageOptions = Omit<AnyPageOptions<Component>, "renderer">;

// An app of the pages, asked without a server. What was reported is kept.
function app(...pages: PageOptions[]) {
	const reported: unknown[] = [];
	let routes: any = bartok();
	for (const options of pages) {
		routes = routes.use(page({ renderer, ...options }));
	}
	const handle = createFetchHandler(
		routes.createHandler({
			onUnhandledError: (error: unknown) => void reported.push(error),
		}),
	);

	return {
		reported,
		get: (path: string) => handle(new Request("http://localhost" + path)),
		post: (path: string, body: BodyInit) =>
			handle(new Request("http://localhost" + path, { method: "POST", body })),
	};
}

// What the plugin does to a module with server forms: names them, and
// exports them by their names.
function named<Forms extends Record<string, ServerForm<any, any>>>(
	given: Forms,
	levels?: Record<string, number>,
) {
	for (const [id, form] of Object.entries(given)) form.id = id;
	const module = { [FORMS_EXPORT]: given };
	return forms(
		Object.fromEntries(
			Object.keys(given).map((id) => [id, () => Promise.resolve(module)]),
		),
		levels,
	);
}

function embedded(document: string): any {
	const block =
		/<script id="bartok-pages-data" type="application\/json">(.*?)<\/script>/s.exec(
			document,
		);
	return parse(block![1]!);
}

const fields = (values: Record<string, string>) => new URLSearchParams(values);

// A guestbook: a load that lists what a server form adds.
function guestbook() {
	const entries: string[] = [];
	const calls: string[] = [];

	const add = serverForm(async (_ctx: object, form: FormData) => {
		const text = String(form.get("text") ?? "");
		calls.push(text);
		if (text === "") return refused(422, { text: "Say something" });
		if (text === "boom") throw new Error("boom");
		if (text === "away") return redirect("/thanks", { status: 303 });
		entries.push(text);
		return { count: entries.length };
	});

	const module: PageModule = {
		serverLoad: () => ({ entries: [...entries] }),
		default: function Guestbook({ entries }: { entries: string[] }) {
			const form = useForm(add);
			return h(
				"form",
				form.props,
				h(
					"ul",
					null,
					entries.map((entry) => h("li", null, entry)),
				),
				form.data && h("p", { id: "said" }, `count ${form.data.count}`),
				form.error &&
					h(
						"p",
						{ id: "refused" },
						`${form.error.status} ${form.error.data?.text}`,
					),
			);
		},
	};

	return { entries, calls, add, module };
}

describe("a form that is sent without a script", () => {
	test("runs the server form, and the page answers with what it left", async () => {
		const book = guestbook();
		const { post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const response = await post(
			"/guestbook?_action=add",
			fields({ text: "hello" }),
		);
		expect(response.status).toBe(200);
		const document = await response.text();
		// The load ran after the function.
		expect(document).toContain("<li>hello</li>");
		expect(document).toContain('<p id="said">count 1</p>');
		// The form posts to where the page is.
		expect(document).toContain(
			'<form method="post" action="/guestbook?_action=add">',
		);
		expect(embedded(document).form).toEqual({
			id: "add",
			ok: true,
			status: 200,
			data: { count: 1 },
		} satisfies FormResult);
	});

	test("takes a form with parts", async () => {
		const book = guestbook();
		const { post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const body = new FormData();
		body.set("text", "in parts");
		const response = await post("/guestbook?_action=add", body);
		expect(await response.text()).toContain("<li>in parts</li>");
	});

	test("keeps the rest of the page's query in the form's address", async () => {
		const book = guestbook();
		const { get, post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const document = await (await get("/guestbook?page=2&_action=old")).text();
		expect(document).toContain('action="/guestbook?page=2&amp;_action=add"');
		// A GET runs nothing, whatever it names.
		expect(book.calls).toEqual([]);
		expect(embedded(document).form).toBeUndefined();

		// And the name of the server form is no part of what the page that
		// answers a form was rendered for.
		const answered = await (
			await post("/guestbook?page=2&_action=add", fields({ text: "hello" }))
		).text();
		expect(embedded(answered).rendered).toBe("/guestbook?page=2");
		const only = await (
			await post("/guestbook?_action=add", fields({ text: "hello" }))
		).text();
		expect(embedded(only).rendered).toBe("/guestbook");
	});

	test("a form that is refused gives the page its status, and the form what it was refused with", async () => {
		const book = guestbook();
		const { post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const response = await post("/guestbook?_action=add", fields({ text: "" }));
		expect(response.status).toBe(422);
		const document = await response.text();
		expect(document).toContain('<p id="refused">422 Say something</p>');
		expect(embedded(document).form).toEqual({
			id: "add",
			ok: false,
			status: 422,
			data: { text: "Say something" },
		});
	});

	test("a form that is refused with a response is refused the same", async () => {
		const add = serverForm((_ctx: object, form: FormData) =>
			form.get("text") === ""
				? refusal(422, { text: "Say something" })
				: { count: 1 },
		);
		expectTypeOf(add).toEqualTypeOf<
			ServerForm<{ count: number }, { readonly text: "Say something" }>
		>();

		const { post } = app({
			pattern: "/guestbook",
			page: { default: () => h("main", null, "A guestbook") },
			forms: named({ add }),
		});

		const response = await post("/guestbook?_action=add", fields({ text: "" }));
		expect(response.status).toBe(422);
		expect(embedded(await response.text()).form).toEqual({
			id: "add",
			ok: false,
			status: 422,
			data: { text: "Say something" },
		});
	});

	test("a redirect is a redirect", async () => {
		const book = guestbook();
		const { post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const response = await post(
			"/guestbook?_action=add",
			fields({ text: "away" }),
		);
		expect(response.status).toBe(303);
		expect(response.headers.get("location")).toBe("/thanks");
	});

	test("what the function throws is reported, and the page is told", async () => {
		const book = guestbook();
		const { post, reported } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const response = await post(
			"/guestbook?_action=add",
			fields({ text: "boom" }),
		);
		expect(response.status).toBe(500);
		expect(embedded(await response.text()).form).toEqual({
			id: "add",
			ok: false,
			status: 500,
		});
		expect(reported).toHaveLength(1);
	});

	test("what the function throws is told to the browser, in development", async () => {
		vi.stubEnv("BARTOK_PAGES_DEV", "true");
		try {
			const book = guestbook();
			const { post, reported } = app({
				pattern: "/guestbook",
				page: book.module,
				forms: named({ add: book.add }),
			});

			const response = await post(
				"/guestbook?_action=add",
				fields({ text: "boom" }),
			);
			expect(embedded(await response.text()).form).toEqual({
				id: "add",
				ok: false,
				status: 500,
				thrown: {
					message: (reported[0] as Error).message,
					stack: (reported[0] as Error).stack,
				},
			});
		} finally {
			vi.unstubAllEnvs();
		}
	});

	test("a form for nothing is not found", async () => {
		const book = guestbook();
		const { post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		for (const path of [
			"/guestbook",
			"/guestbook?_action=other",
			"/guestbook?_action=constructor",
		]) {
			const response = await post(path, fields({ text: "hello" }));
			expect([path, response.status]).toEqual([path, 404]);
		}

		expect(book.calls).toEqual([]);
	});

	test("a page without server forms takes no form", async () => {
		const book = guestbook();
		const { post } = app({ pattern: "/guestbook", page: book.module });

		const response = await post(
			"/guestbook?_action=add",
			fields({ text: "hello" }),
		);
		expect(response.status).toBe(405);
	});
});

test("a page that the browser renders takes a form where its data is alone", async () => {
	const book = guestbook();
	const { post } = app({
		pattern: "/guestbook",
		page: book.module,
		forms: named({ add: book.add }),
		mode: "client",
	});

	// It has no form before its script runs, which sends it there.
	const response = await post(
		"/guestbook?_action=add",
		fields({ text: "hello" }),
	);
	expect(response.status).toBe(405);
	expect(book.calls).toEqual([]);

	const sent = await post(
		"/_app/data/guestbook/data.json?_action=add",
		fields({ text: "hello" }),
	);
	expect(sent.status).toBe(200);
	expect(parse(await sent.text())).toMatchObject({
		data: [{ entries: ["hello"] }],
		form: { id: "add", ok: true },
	});
});

describe("a form that a script sends", () => {
	test("is answered with the page's data and what became of the form", async () => {
		const book = guestbook();
		const { post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const response = await post(
			"/_app/data/guestbook/data.json?_action=add",
			fields({ text: "hello" }),
		);
		expect(response.status).toBe(200);
		const payload = parse(await response.text());
		expect(payload.data).toEqual([{ entries: ["hello"] }]);
		expect(payload.form).toEqual({
			id: "add",
			ok: true,
			status: 200,
			data: { count: 1 },
		});
	});

	test("is told of a redirect in the answer", async () => {
		const book = guestbook();
		const { post } = app({
			pattern: "/guestbook",
			page: book.module,
			forms: named({ add: book.add }),
		});

		const response = await post(
			"/_app/data/guestbook/data.json?_action=add",
			fields({ text: "away" }),
		);
		expect(response.status).toBe(200);
		expect(parse(await response.text())).toMatchObject({
			redirect: "/thanks",
			status: 303,
		});
	});

	test("has somewhere to send it for a page without data of the server", async () => {
		const said: string[] = [];
		const say = serverForm((_ctx: object, form: FormData) => {
			said.push(String(form.get("text")));
		});
		const { post, get } = app({
			pattern: "/plain",
			page: { default: () => h("p", null, "plain") },
			data: false,
			forms: named({ say }),
		});

		const response = await post(
			"/_app/data/plain/data.json?_action=say",
			fields({ text: "hello" }),
		);
		expect(parse(await response.text()).form).toEqual({
			id: "say",
			ok: true,
			status: 200,
		});
		expect(said).toEqual(["hello"]);
		// Its data is still not asked for.
		expect((await get("/_app/data/plain/data.json")).status).toBe(405);
	});

	test("for a page whose pattern ends in a rest", async () => {
		const seen: string[] = [];
		const note = serverForm((ctx: { params: { rest: string } }) => {
			seen.push(ctx.params.rest);
		});
		const { post } = app({
			pattern: "/docs{+rest}",
			page: { default: () => h("p", null, "docs") },
			forms: named({ note }),
		});

		await post("/_app/data/docs/a/b/data.json?_action=note", fields({}));
		await post("/docs/a/b?_action=note", fields({}));
		await post("/docs/a/b/?_action=note", fields({}));
		expect(seen).toEqual(["/a/b", "/a/b", "/a/b"]);
	});
});

describe("a server form with a schema", () => {
	// A schema that takes a form: a title that is there.
	const NewPost: StandardSchema<FormData, { title: string }> = {
		"~standard": {
			version: 1,
			vendor: "test",
			validate(value) {
				const title = (value as FormData).get("title");
				return typeof title === "string" && title !== ""
					? { value: { title } }
					: { issues: [{ message: "A title is needed", path: ["title"] }] };
			},
		},
	};

	function posts(schema = NewPost) {
		const titles: string[] = [];
		const create = serverForm(schema, (_ctx: object, input) => {
			expectTypeOf(input).toEqualTypeOf<{ title: string }>();
			titles.push(input.title);
			return { title: input.title };
		});
		expectTypeOf(create).toEqualTypeOf<ServerForm<{ title: string }, never>>();

		const options: PageOptions = {
			pattern: "/posts",
			page: {
				default: function Posts() {
					const form = useForm(create);
					return h(
						"form",
						form.props,
						form.error?.issues?.map((issue) =>
							h("p", null, `${issue.path?.join(".")}: ${issue.message}`),
						),
					);
				},
			},
			forms: named({ create }),
		};
		return { titles, options };
	}

	test("is given what the schema made of the form", async () => {
		const { titles, options } = posts();
		const { post } = app(options);

		const response = await post(
			"/posts?_action=create",
			fields({ title: "One" }),
		);
		expect(response.status).toBe(200);
		expect(titles).toEqual(["One"]);
	});

	test("is not run for a form that the schema finds something wrong with", async () => {
		const { titles, options } = posts();
		const { post } = app(options);

		const response = await post("/posts?_action=create", fields({}));
		expect(response.status).toBe(422);
		const document = await response.text();
		expect(document).toContain("<p>title: A title is needed</p>");
		expect(embedded(document).form).toEqual({
			id: "create",
			ok: false,
			status: 422,
			issues: [{ message: "A title is needed", path: ["title"] }],
		});
		expect(titles).toEqual([]);
	});

	test("is told from the schema where that is a function, as one of ArkType is", async () => {
		const { titles, options } = posts(
			Object.assign(() => "not the handler", NewPost),
		);
		const { post } = app(options);

		const taken = await post("/posts?_action=create", fields({ title: "One" }));
		expect(taken.status).toBe(200);
		expect(titles).toEqual(["One"]);
		expect((await post("/posts?_action=create", fields({}))).status).toBe(422);
	});
});

describe("a form that was not taken, and what was typed into it", () => {
	// A schema that takes a form: a name that is there.
	const Account: StandardSchema<FormData, { name: string }> = {
		"~standard": {
			version: 1,
			vendor: "test",
			validate(value) {
				const name = (value as FormData).get("name");
				return typeof name === "string" && name !== ""
					? { value: { name } }
					: { issues: [{ message: "A name is needed", path: ["name"] }] };
			},
		},
	};

	function account(keepValues?: boolean | string[]) {
		const signUp = serverForm(
			Account,
			(_ctx: object, input) =>
				input.name === "taken" ? refused(409, "taken") : { name: input.name },
			{ keepValues },
		);
		const options: PageOptions = {
			pattern: "/sign-up",
			page: {
				default: function SignUp() {
					const form = useForm(signUp);
					return h(
						"form",
						form.props,
						h("input", { name: "name", defaultValue: form.values.get("name") }),
						h("input", {
							name: "email",
							defaultValue: form.values.get("email"),
						}),
						h("input", { name: "password", type: "password" }),
						h("p", null, form.values.getAll("interest").join("+")),
					);
				},
			},
			forms: named({ signUp }),
		};
		return options;
	}

	const typed = () => {
		const body = new URLSearchParams();
		body.append("name", "");
		body.append("email", "ada@example.com");
		body.append("password", "hunter2");
		body.append("interest", "maths");
		body.append("interest", "engines");
		return body;
	};

	test("is given back nothing, unless its server form keeps the values", async () => {
		const { post } = app(account());

		const response = await post("/sign-up?_action=signUp", typed());
		expect(response.status).toBe(422);
		const document = await response.text();
		expect(embedded(document).form.values).toBeUndefined();
		expect(document).not.toContain("ada@example.com");
		expect(document).not.toContain("hunter2");
	});

	test("is given back the fields that its server form names", async () => {
		const { post } = app(account(["name", "email", "interest"]));

		const response = await post("/sign-up?_action=signUp", typed());
		expect(response.status).toBe(422);
		const document = await response.text();
		expect(embedded(document).form).toEqual({
			id: "signUp",
			ok: false,
			status: 422,
			issues: [{ message: "A name is needed", path: ["name"] }],
			values: [
				["name", ""],
				["email", "ada@example.com"],
				["interest", "maths"],
				["interest", "engines"],
			],
		});
		// The form that is rendered again has them.
		expect(document).toContain('<input name="email" value="ada@example.com"/>');
		expect(document).toContain("<p>maths+engines</p>");
		// And nothing of a field that was not named.
		expect(document).not.toContain("hunter2");
	});

	test("is given back every field of text when its server form says so", async () => {
		const { post } = app(account(true));

		const body = new FormData();
		body.set("name", "taken");
		body.set("email", "ada@example.com");
		body.set("portrait", new File(["png"], "ada.png", { type: "image/png" }));
		// What the function refused is given back as what a schema refused is.
		const response = await post("/sign-up?_action=signUp", body);
		expect(response.status).toBe(409);
		const document = await response.text();
		// A file is not.
		expect(embedded(document).form.values).toEqual([
			["name", "taken"],
			["email", "ada@example.com"],
		]);
		expect(document).toContain('<input name="name" value="taken"/>');
	});

	test("has no values when the form was taken", async () => {
		const { post } = app(account(true));

		const response = await post(
			"/sign-up?_action=signUp",
			fields({ name: "Ada", email: "ada@example.com" }),
		);
		expect(response.status).toBe(200);
		const document = await response.text();
		expect(embedded(document).form).toEqual({
			id: "signUp",
			ok: true,
			status: 200,
			data: { name: "Ada" },
		});
		expect(document).not.toContain("ada@example.com");
	});

	test("is given back nothing where a script sent it: it is still on the screen", async () => {
		const { post } = app(account(true));

		const response = await post(
			"/_app/data/sign-up/data.json?_action=signUp",
			typed(),
		);
		expect(response.status).toBe(422);
		const text = await response.text();
		expect(parse(text).form.values).toBeUndefined();
		expect(text).not.toContain("ada@example.com");
	});
});

describe("what guards a page guards its forms", () => {
	const signedIn: any = chain().beforeHandler((ctx) =>
		ctx.request.headers.get("x-user") ? undefined : fail(ctx, "signedOut", 401),
	);

	function guarded(layout: LayoutModule) {
		const calls: string[] = [];
		const remove = serverForm(() => {
			calls.push("remove");
		});
		const made = app({
			pattern: "/admin",
			layouts: [layout],
			chain: layout.serverHooks
				? signedIn
				: chain().beforeHandler(serverBefore(0, layout.serverBeforeLoad!)),
			page: { default: () => h("p", null, "admin") },
			forms: named({ remove }),
		});
		return { calls, ...made };
	}

	const Boundary: Component = (props: { status: number }) =>
		h("p", { id: "boundary" }, `refused ${props.status}`);

	test("a hook of a layout that refuses the page", async () => {
		const { calls, post } = guarded({ serverHooks: signedIn, Boundary });

		const response = await post("/admin?_action=remove", fields({}));
		expect(response.status).toBe(401);
		expect(await response.text()).toContain('<p id="boundary">refused 401</p>');
		expect(calls).toEqual([]);

		const asked = await post(
			"/_app/data/admin/data.json?_action=remove",
			fields({}),
		);
		expect(parse(await asked.text()).failure).toMatchObject({ status: 401 });
		expect(calls).toEqual([]);
	});

	test("a before-load that refuses the page", async () => {
		const { calls, post } = guarded({
			serverBeforeLoad: () => refused(403),
			Boundary,
		});

		const response = await post("/admin?_action=remove", fields({}));
		expect(response.status).toBe(403);
		expect(calls).toEqual([]);
	});
});

describe("a server form is behind the layouts above its own module", () => {
	const Boundary: Component = (props: { status: number }) =>
		h("p", { id: "boundary" }, `refused ${props.status}`);

	// A folder that only somebody who signed in sees, with a form to sign
	// in that is outside it, and one to remove something that is a page's
	// own.
	let handle: (request: Request) => Response | Promise<Response>;
	function protectedFolder() {
		const order: string[] = [];
		const signIn = serverForm(
			// What the before-loads returned is the loads', and no part of
			// the context that a server form has.
			(ctx: object, form: FormData) => {
				order.push(`signIn ${"locals" in ctx ? "with" : "without"} locals`);
				const name = String(form.get("name") ?? "");
				if (name === "") return refused(422, { name: "Who?" });
				if (name === "away") return redirect("/admin", { status: 303 });
				return { welcome: name };
			},
		);
		const remove = serverForm(() => void order.push("remove"));

		const root: LayoutModule = {
			serverBeforeLoad: () => {
				order.push("root");
				return { site: "here" };
			},
			Boundary,
		};
		const inner: LayoutModule = {
			serverBeforeLoad: ({ ctx }: any) => {
				order.push("inner");
				return ctx.request.headers.get("x-user")
					? { user: "somebody" }
					: refused(401);
			},
		};
		const module: PageModule = {
			serverLoad: () => (order.push("load"), {}),
			default: function Admin() {
				const form = useForm(signIn);
				return h(
					"p",
					{ id: "admin" },
					form.data ? `welcome ${form.data.welcome}` : "admin",
				);
			},
		};

		const reported: unknown[] = [];
		handle = createFetchHandler(
			bartok()
				.use(
					page({
						renderer,
						id: 0,
						pattern: "/admin",
						layouts: [root, inner],
						chain: chain()
							.beforeHandler(serverBefore(0, root.serverBeforeLoad!))
							.beforeHandler(serverBefore(1, inner.serverBeforeLoad!)),
						page: module,
						forms: named({ signIn, remove }, { signIn: 1 }),
					}),
				)
				.createHandler({
					onUnhandledError: (error: unknown) => void reported.push(error),
				}),
		);
		const post = (
			path: string,
			body: BodyInit,
			headers?: Record<string, string>,
		) =>
			handle(
				new Request("http://localhost" + path, {
					method: "POST",
					body,
					headers,
				}),
			);

		return { order, post, reported, root, inner, module };
	}

	test("it runs before a level further in, which would have refused the page", async () => {
		const { order, post } = protectedFolder();

		const response = await post(
			"/admin?_action=signIn",
			fields({ name: "away" }),
		);
		expect(response.status).toBe(303);
		expect(response.headers.get("location")).toBe("/admin");
		// With what the layouts above it made, and nothing after it.
		expect(order).toEqual(["root", "signIn without locals"]);

		order.length = 0;
		const asked = await post(
			"/_app/data/admin/data.json?_action=signIn",
			fields({ name: "away" }),
		);
		expect(asked.status).toBe(200);
		expect(order).toEqual(["root", "signIn without locals"]);
	});

	test("the page goes on after it, and may still be refused", async () => {
		const { order, post } = protectedFolder();

		const response = await post(
			"/admin?_action=signIn",
			fields({ name: "Ada" }),
		);
		expect(response.status).toBe(401);
		const document = await response.text();
		expect(document).toContain('<p id="boundary">refused 401</p>');
		// The page is told what became of the form all the same.
		expect(embedded(document)).toMatchObject({
			failure: { level: 1, status: 401 },
			form: { id: "signIn", ok: true, data: { welcome: "Ada" } },
		});
		expect(order).toEqual(["root", "signIn without locals", "inner"]);
	});

	test("the page is shown with what the form left, where nothing refuses it", async () => {
		const { order, post } = protectedFolder();

		const response = await post(
			"/admin?_action=signIn",
			fields({ name: "Ada" }),
			{ "x-user": "ada" },
		);
		expect(response.status).toBe(200);
		expect(await response.text()).toContain('<p id="admin">welcome Ada</p>');
		expect(order).toEqual(["root", "signIn without locals", "inner", "load"]);

		order.length = 0;
		const asked = await post(
			"/_app/data/admin/data.json?_action=signIn",
			fields({ name: "" }),
		);
		expect(parse(await asked.text())).toMatchObject({
			failure: { level: 1, status: 401 },
			form: { id: "signIn", ok: false, status: 422, data: { name: "Who?" } },
		});
	});

	test("a page's own server form is behind everything that the page is", async () => {
		const { order, post } = protectedFolder();

		const refusedOne = await post("/admin?_action=remove", fields({}));
		expect(refusedOne.status).toBe(401);
		expect(order).toEqual(["root", "inner"]);

		order.length = 0;
		const taken = await post("/admin?_action=remove", fields({}), {
			"x-user": "ada",
		});
		expect(taken.status).toBe(200);
		expect(order).toEqual(["root", "inner", "remove", "load"]);
	});

	test("a body that is no form is a failure of the level that was reached", async () => {
		const { order, post, reported } = protectedFolder();

		const response = await post("/admin?_action=signIn", "name=Ada", {
			"content-type": "text/plain",
		});
		expect(response.status).toBe(415);
		expect(embedded(await response.text()).failure).toMatchObject({
			status: 415,
			data: { name: "unsupportedMediaType" },
		});
		expect(order).toEqual(["root"]);
		expect(reported).toEqual([]);

		// And a form for nothing is not read at all.
		const nothing = await post("/admin?_action=nothing", "name=Ada", {
			"content-type": "text/plain",
			"x-user": "ada",
		});
		expect(nothing.status).toBe(404);
	});

	test("a page that stays is as it was after a form that it is refused after", async () => {
		const { post, root, inner, module } = protectedFolder();
		let headers: Record<string, string> | undefined = { "x-user": "ada" };
		const client = createClient({
			routes: [
				{
					layouts: [() => Promise.resolve(root), () => Promise.resolve(inner)],
					page: () => Promise.resolve(module),
					data: true,
				},
			],
			find: () => ({ found: true, data: 0, params: {} }),
			origin: "http://localhost",
			reload: () => {},
			fetch: (url, init) =>
				Promise.resolve(
					init.method === "POST"
						? post(url, init.body as FormData, headers)
						: handle(new Request("http://localhost" + url, { headers })),
				),
		});
		const first = (await client.load("http://localhost/admin")) as Shown;
		client.show(first);
		const shows: boolean[] = [];
		client.subscribe((_shown, again) => void shows.push(again));
		const body = (name: string) => {
			const form = new FormData();
			form.set("name", name);
			return form;
		};

		// The session ended, and the form is one that is not taken.
		headers = undefined;
		const kept = await client.submit("signIn", body(""), true);
		expect(kept).toMatchObject({
			shown: { payload: { data: first.payload.data } },
		});
		const shown = client.current()!;
		expect(shown.payload.failure).toBeUndefined();
		expect(shown.payload.form).toMatchObject({
			id: "signIn",
			ok: false,
			status: 422,
		});
		// The same page, with something new.
		expect(shows).toEqual([true]);

		// One that did not get as far as its server form is told so.
		expect(await client.submit("remove", body(""), true)).toEqual({
			failed: 401,
		});
		expect(client.current()).toBe(shown);

		// Without that word the page is shown as it came back.
		await client.submit("signIn", body(""));
		expect(client.current()!.payload).toMatchObject({
			failure: { level: 1, status: 401 },
			form: { id: "signIn", ok: false, status: 422 },
		});
		expect(shows).toEqual([true, false]);
	});

	test("one that is behind no layout runs before the hooks of the outermost", async () => {
		const order: string[] = [];
		const ping = serverForm(() => void order.push("ping"));
		const hooks: any = chain().beforeHandler((ctx) => {
			order.push("hooks");
			return fail(ctx, "signedOut", 401);
		});
		const { post } = app({
			pattern: "/admin",
			layouts: [{ serverHooks: hooks, Boundary }],
			chain: hooks,
			page: { default: () => h("p", null, "admin") },
			forms: named({ ping }, { ping: 0 }),
		});

		const response = await post("/admin?_action=ping", fields({}));
		expect(response.status).toBe(401);
		expect(order).toEqual(["ping", "hooks"]);
	});

	test("the hooks of a level wait for it", async () => {
		const order: string[] = [];
		const signIn = serverForm(async () => {
			await new Promise((resolve) => setTimeout(resolve, 5));
			order.push("signIn");
			return redirect("/admin", { status: 303 });
		});
		const hooks: any = chain().beforeHandler(() => void order.push("hooks"));
		const { post } = app({
			pattern: "/admin",
			layouts: [{}, { serverHooks: hooks }],
			chain: chain().beforeHandler(entering(1)).use(hooks),
			page: { default: () => h("p", null, "admin") },
			forms: named({ signIn }, { signIn: 1 }),
		});

		const response = await post("/admin?_action=signIn", fields({}));
		expect(response.status).toBe(303);
		expect(order).toEqual(["signIn"]);
	});
});

describe("the browser's client sends a form", () => {
	const ORIGIN = "http://localhost";

	// The guestbook and a page beside it, and a client whose requests go
	// to the server's handler.
	async function browser(options: Partial<ClientOptions> = {}, data = true) {
		const book = guestbook();
		const other: PageModule = { default: () => h("p", null, "other") };
		const { get, post } = app(
			{
				pattern: "/guestbook",
				id: 0,
				page: book.module,
				forms: named({ add: book.add }),
			},
			{ pattern: "/other", id: 1, page: other, data: false },
		);

		const asked: string[] = [];
		const client = createClient({
			routes: [
				{ layouts: [], page: () => Promise.resolve(book.module), data },
				{ layouts: [], page: () => Promise.resolve(other), data: false },
			],
			find: (_method, path) =>
				path === "/guestbook"
					? { found: true, data: 0, params: {} }
					: path === "/other"
						? { found: true, data: 1, params: {} }
						: { found: false },
			origin: ORIGIN,
			reload: () => {},
			fetch: (url, init) => {
				asked.push(`${init.method ?? "GET"} ${url}`);
				return Promise.resolve(
					init.method === "POST" ? post(url, init.body as FormData) : get(url),
				);
			},
			...options,
		});

		const first = (await client.load(ORIGIN + "/guestbook?page=2")) as Shown;
		client.show(first);
		asked.length = 0;
		return { client, first, asked, book };
	}

	const body = (text: string) => {
		const form = new FormData();
		form.set("text", text);
		return form;
	};

	test("to where the page's data is, and shows the page as it is after it", async () => {
		const { client, first, asked } = await browser();

		const sent = await client.submit("add", body("hello"));
		expect(asked).toEqual([
			"POST /_app/data/guestbook/data.json?page=2&_action=add",
		]);
		expect(sent).toMatchObject({
			shown: {
				url: first.url,
				payload: {
					data: [{ entries: ["hello"] }],
					form: { id: "add", ok: true, status: 200, data: { count: 1 } },
				},
			},
		});
		expect(client.current()).toBe((sent as { shown: Shown }).shown);
		expect(client.current()!.page).toBe(first.page);
	});

	test("a form that was refused is a page that is shown too", async () => {
		const { client } = await browser();

		await client.submit("add", body(""));
		expect(client.current()!.payload.form).toEqual({
			id: "add",
			ok: false,
			status: 422,
			data: { text: "Say something" },
		});
	});

	test("says where a redirect leads, and follows nothing", async () => {
		const { client, first, asked } = await browser();

		expect(await client.submit("add", body("away"))).toEqual({
			redirect: ORIGIN + "/thanks",
		});
		expect(asked).toHaveLength(1);
		expect(client.current()).toBe(first);
	});

	test("says so when nothing that it understands came back, and sends nothing again", async () => {
		const { client, first, asked } = await browser();

		expect(await client.submit("nothing", body("hello"))).toEqual({
			failed: 404,
		});
		expect(asked).toHaveLength(1);
		expect(client.current()).toBe(first);
	});

	describe("to a server of another build, where the function runs all the same", () => {
		// The page is shown as the server of the client's build gave it.
		const deployed = async (data = true) => {
			const made = await browser({ buildId: "old" }, data);
			const { client, book } = made;
			const page = (await client.adopt(
				{
					pages: "old",
					route: 0,
					params: {},
					data: [{ entries: ["before"] }],
					common: {},
				},
				ORIGIN + "/guestbook",
				true,
			)) as Shown;
			made.asked.length = 0;
			return { ...made, page, book };
		};

		test("shows that it was accepted, on the page as it was, and says that the page is to be loaded again", async () => {
			const { client, page, asked, book } = await deployed();

			const sent = await client.submit("add", body("hello"));
			expect(book.entries).toEqual(["hello"]);
			expect(asked).toHaveLength(1);
			expect(sent).toEqual({ shown: client.current(), reload: true });
			expect(client.current()!.payload).toEqual({
				...page.payload,
				form: { id: "add", ok: true, status: 200, data: { count: 1 } },
			});
		});

		test("asks for no other load of a page that stays, or that has nothing of the server", async () => {
			const staying = await deployed();
			expect(await staying.client.submit("add", body("hello"), true)).toEqual({
				shown: staying.client.current(),
			});

			const without = await deployed(false);
			expect(await without.client.submit("add", body("hello"))).toEqual({
				shown: without.client.current(),
			});
			expect(without.client.current()!.payload.form).toMatchObject({
				ok: true,
			});
		});

		test("shows that it was refused, on the page as it was", async () => {
			const { client, page } = await deployed();

			expect(await client.submit("add", body(""))).toEqual({
				shown: client.current(),
			});
			expect(client.current()!.payload).toEqual({
				...page.payload,
				form: {
					id: "add",
					ok: false,
					status: 422,
					data: { text: "Say something" },
				},
			});
		});

		test("says where a redirect leads", async () => {
			const { client } = await deployed();
			expect(await client.submit("add", body("away"))).toEqual({
				redirect: ORIGIN + "/thanks",
			});
		});

		test("says that it failed where there is no such function any more", async () => {
			const { client, page } = await deployed();
			expect(await client.submit("nothing", body("hello"))).toEqual({
				failed: 404,
			});
			expect(client.current()).toBe(page);
		});
	});

	test("does not show the page when another is shown by then", async () => {
		const { client, book } = await browser();

		const sending = client.submit("add", body("late"));
		const other = (await client.load(ORIGIN + "/other")) as Shown;
		client.show(other);

		expect(await sending).toMatchObject({ shown: { url: expect.any(String) } });
		expect(client.current()).toBe(other);
		// It was taken all the same.
		expect(book.entries).toEqual(["late"]);
	});
});
