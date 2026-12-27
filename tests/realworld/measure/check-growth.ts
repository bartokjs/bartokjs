/* oxlint-disable no-console */
// Says how the time of the type checker grows with the number of routes, on
// the four frameworks. `check-time.ts` has the RealWorld API, which has 19
// routes; what a framework's types cost shows with a few hundred.
//
// The same routes are generated for each framework, written as its own
// apps here are: modules of 25 routes, put together under a prefix each.
// Every other route is a GET with a parameter in its path, and the others
// are a POST with a parameter and a body that is checked against a schema
// (Zod on Bartok and on Hono, TypeBox on Elysia and on Fastify). Every route
// reads a user from its context and answers in one of three ways, with a
// 200, a 403 or a 400. On Fastify each answer has a schema, as its app here
// has them.
//
// Each app is checked alone, and with a client that is typed from it and
// calls every route once, in a function of its own that looks at the answer
// by its status. Bartok's client is there twice: made from the app's type,
// and from a table of its routes that was given a name
// (`interface Api extends RouteTable<typeof app> {}`), which is what its
// documentation says to do for an app with many routes. Fastify has no
// such client.
//
// A program that the checker refuses, or does not finish in five minutes,
// is said to have failed, with the first error.
//
// Usage: node measure/check-growth.ts [--sizes 100,250,500] [--rounds 3]
//                                     [--only bartok,hono] [--keep]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { exec, median, option } from "../load/servers.ts";

const ROUNDS = option("rounds", 3);
const GROUP = 25;

function words(name: string): string[] | undefined {
	const at = process.argv.indexOf(`--${name}`);
	return at === -1 ? undefined : process.argv[at + 1]?.split(",");
}
const SIZES = (words("sizes") ?? ["100", "250", "500"]).map(Number);
const ONLY = words("only");
const KEEP = process.argv.includes("--keep");

const root = path.join(import.meta.dirname, "..");
// Inside the package, so that what is generated finds the frameworks; its
// name keeps it out of the repository.
const out = path.join(import.meta.dirname, "growth.local");
const require = createRequire(import.meta.url);
// By the package's folder: TypeScript 7 exports nothing but its
// `package.json` and its API.
const tsc = path.join(
	path.dirname(require.resolve("typescript/package.json")),
	"bin/tsc",
);
const { version } = require("typescript/package.json") as { version: string };

const USER = "{ id: number; name: string; admin: boolean }";
const ITEM = (i: number) => `[{ a: ${i}, b: "x", c: [1, 2, 3] }]`;
const FORBIDDEN = (i: number) => `{ error: "forbidden" as const, route: ${i} }`;
const INVALID = `{ error: "invalid" as const, issues: [{ path: ["a"], message: "m" }] }`;
const BODY = (i: number) => `{ title${i}: "a", n: 1, nested: { a: "x" } }`;

const hasBody = (i: number) => i % 2 === 1;
const groupOf = (i: number) => Math.floor(i / GROUP);

// The modules of an app: what opens one, its routes, and what closes it.
function modules(
	n: number,
	open: (g: number) => string,
	route: (i: number) => string,
	close: string,
): string {
	let code = "";
	for (let g = 0; g * GROUP < n; g++) {
		code += open(g);
		for (let i = g * GROUP; i < Math.min(n, (g + 1) * GROUP); i++) {
			code += `\n\t${route(i)}`;
		}
		code += close;
	}
	return code;
}

function each(n: number, text: (i: number) => string): string {
	let code = "";
	for (let i = 0; i < n; i++) code += text(i);
	return code;
}

const groups = (n: number, text: (g: number) => string) =>
	each(Math.ceil(n / GROUP), text);

// One function for each route, which calls it and looks at what it
// answered.
function calls(n: number, call: (i: number) => string): string {
	return each(
		n,
		(i) => `
export async function call${i}() {
${call(i)}
}
`,
	);
}

interface Framework {
	name: string;
	title: string;
	app(n: number): string;
	/** The clients, by the name of their file. */
	clients: Record<string, { title: string; code(n: number): string }>;
}

const zodBody = (i: number) =>
	`const Body${i} = z.object({ title${i}: z.string().min(1), tags: z.array(z.string()).optional(), n: z.number().int(), nested: z.object({ a: z.string(), b: z.boolean().optional() }) });\n`;

const typeBoxBody = (t: string) => (i: number) =>
	`const Body${i} = ${t}.Object({ title${i}: ${t}.String({ minLength: 1 }), tags: ${t}.Optional(${t}.Array(${t}.String())), n: ${t}.Integer(), nested: ${t}.Object({ a: ${t}.String(), b: ${t}.Optional(${t}.Boolean()) }) });\n`;

const bartok: Framework = {
	name: "bartok",
	title: "Bartok",
	app(n) {
		const answer = (i: number, extra: string) =>
			`ctx.user.admin ? json({ r${i}: ctx.params.id, n: ${i}, user: ctx.user, at: new Date(), list: ${ITEM(i)}${extra} }) : ctx.user.id > 5 ? json(${FORBIDDEN(i)}, { status: 403 }) : json(${INVALID}, { status: 400 })`;
		return `import { bartok, json, parseJson, type BaseContext } from "bartokjs";
import { z } from "zod";

type Context = BaseContext & { user: ${USER} };

${each(n, (i) => (hasBody(i) ? zodBody(i) : ""))}
${modules(
	n,
	(g) => `const group${g} = bartok<Context>()`,
	(i) =>
		hasBody(i)
			? `.post("/r${i}/{id}", parseJson(Body${i}), (ctx) => ${answer(i, `, title: ctx.body.title${i}`)})`
			: `.get("/r${i}/{id}", (ctx) => ${answer(i, "")})`,
	";\n",
)}
export const app = bartok<Context>()${groups(n, (g) => `\n\t.use("/g${g}", group${g})`)};
`;
	},
	clients: Object.fromEntries(
		(
			[
				["client", "from the app's type", false],
				["named", "from a named table", true],
			] as const
		).map(([file, title, named]) => [
			file,
			{
				title: `with a client, ${title}`,
				code: (
					n: number,
				) => `import { createClient${named ? ", type RouteTable" : ""} } from "bartokjs/client";
import type { app } from "./app.ts";

${named ? "interface Api extends RouteTable<typeof app> {}\nconst client = createClient<Api>();" : "const client = createClient<typeof app>();"}
const use = (...values: unknown[]) => void values;
${calls(
	n,
	(i) => `	const r = await client.${
		hasBody(i)
			? `post("/g${groupOf(i)}/r${i}/{id}", { params: { id: "1" }, body: ${BODY(i)} })`
			: `get("/g${groupOf(i)}/r${i}/{id}", { params: { id: "1" } })`
	};
	if (r.status === 200) use(r.body.r${i}, r.body.user.name);
	else if (r.status === 403) use(r.body.error);
	else if (r.status === 400) use(r.body);
	else use(r.status, r.body);`,
)}`,
			},
		]),
	),
};

const hono: Framework = {
	name: "hono",
	title: "Hono",
	app(n) {
		const answer = (i: number, extra: string) =>
			`{ const user = c.var.user; return user.admin ? c.json({ r${i}: c.req.param("id"), n: ${i}, user, at: new Date(), list: ${ITEM(i)}${extra} }, 200) : user.id > 5 ? c.json(${FORBIDDEN(i)}, 403) : c.json(${INVALID}, 400); }`;
		return `import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";

type Env = { Variables: { user: ${USER} } };

${each(n, (i) => (hasBody(i) ? zodBody(i) : ""))}
${modules(
	n,
	(g) => `const group${g} = new Hono<Env>()`,
	(i) =>
		hasBody(i)
			? `.post("/r${i}/:id", zValidator("json", Body${i}), (c) => ${answer(i, `, title: c.req.valid("json").title${i}`)})`
			: `.get("/r${i}/:id", (c) => ${answer(i, "")})`,
	";\n",
)}
export const app = new Hono<Env>()${groups(n, (g) => `\n\t.route("/g${g}", group${g})`)};
`;
	},
	clients: {
		client: {
			title: "with a client",
			code: (n) => `import { hc } from "hono/client";
import type { app } from "./app.ts";

const client = hc<typeof app>("http://localhost");
const use = (...values: unknown[]) => void values;
${calls(
	n,
	(i) => `	const r = await client.g${groupOf(i)}.r${i}[":id"].${
		hasBody(i)
			? `$post({ param: { id: "1" }, json: ${BODY(i)} })`
			: `$get({ param: { id: "1" } })`
	};
	if (r.status === 200) {
		const body = await r.json();
		use(body.r${i}, body.user.name);
	} else if (r.status === 403) use((await r.json()).error);
	else use(await r.json());`,
)}`,
		},
	},
};

const elysia: Framework = {
	name: "elysia",
	title: "Elysia",
	app(n) {
		const answer = (i: number, extra: string) =>
			`user.admin ? { r${i}: params.id, n: ${i}, user, at: new Date(), list: ${ITEM(i)}${extra} } : user.id > 5 ? status(403, ${FORBIDDEN(i)}) : status(400, ${INVALID})`;
		return `import { Elysia, t } from "elysia";

const who = new Elysia({ name: "who" }).derive({ as: "scoped" }, () => ({
	user: { id: 1, name: "a", admin: true } as ${USER},
}));

${each(n, (i) => (hasBody(i) ? typeBoxBody("t")(i) : ""))}
${modules(
	n,
	(g) => `const group${g} = new Elysia({ prefix: "/g${g}" })\n\t.use(who)`,
	(i) =>
		hasBody(i)
			? `.post("/r${i}/:id", ({ params, body, user, status }) => ${answer(i, `, title: body.title${i}`)}, { body: Body${i} })`
			: `.get("/r${i}/:id", ({ params, user, status }) => ${answer(i, "")})`,
	";\n",
)}
export const app = new Elysia()${groups(n, (g) => `\n\t.use(group${g})`)};
`;
	},
	clients: {
		client: {
			title: "with a client",
			code: (n) => `import { treaty } from "@elysia/eden";
import type { app } from "./app.ts";

const client = treaty<typeof app>("localhost");
const use = (...values: unknown[]) => void values;
${calls(
	n,
	(
		i,
	) => `	const { data, error } = await client.g${groupOf(i)}.r${i}({ id: "1" }).${
		hasBody(i) ? `post(${BODY(i)})` : "get()"
	};
	if (error === null) use(data.r${i}, data.user.name);
	else if (error.status === 403) use(error.value.error);
	else if (error.status === 400) use(error.value);
	else use(error.status);`,
)}`,
		},
	},
};

const fastify: Framework = {
	name: "fastify",
	title: "Fastify",
	app(n) {
		const route = (i: number) => {
			const body = hasBody(i);
			return `fastify.${body ? "post" : "get"}("/r${i}/:id", { schema: { params: Params, ${body ? `body: Body${i}, ` : ""}response: { 200: Answer${i}, 403: Forbidden, 400: Invalid } } }, async (request, reply) => {
		const { user } = request;
		if (user.admin) return reply.code(200).send({ r${i}: request.params.id, n: ${i}, user, at: new Date().toISOString(), list: ${ITEM(i)}${body ? `, title: request.body.title${i}` : ""} });
		if (user.id > 5) return reply.code(403).send(${FORBIDDEN(i)});
		return reply.code(400).send(${INVALID});
	});`;
		};
		return `import type { FastifyPluginCallbackTypebox } from "@fastify/type-provider-typebox";
import Fastify from "fastify";
import { Type } from "typebox";

declare module "fastify" {
	interface FastifyRequest {
		user: ${USER};
	}
}

const Params = Type.Object({ id: Type.String() });
const User = Type.Object({ id: Type.Number(), name: Type.String(), admin: Type.Boolean() });
const Item = Type.Object({ a: Type.Number(), b: Type.String(), c: Type.Array(Type.Number()) });
const Forbidden = Type.Object({ error: Type.Literal("forbidden"), route: Type.Number() });
const Invalid = Type.Object({ error: Type.Literal("invalid"), issues: Type.Array(Type.Object({ path: Type.Array(Type.String()), message: Type.String() })) });

${each(n, (i) => (hasBody(i) ? typeBoxBody("Type")(i) : ""))}
${each(n, (i) => `const Answer${i} = Type.Object({ r${i}: Type.String(), n: Type.Number(), user: User, at: Type.String(), list: Type.Array(Item)${hasBody(i) ? ", title: Type.String()" : ""} });\n`)}
${modules(
	n,
	(g) =>
		`const group${g}: FastifyPluginCallbackTypebox = (fastify, _options, done) => {`,
	route,
	"\n\tdone();\n};\n",
)}
export const app = Fastify();
${groups(n, (g) => `app.register(group${g}, { prefix: "/g${g}" });\n`)}`;
	},
	clients: {},
};

const FRAMEWORKS = [bartok, hono, elysia, fastify].filter(
	(framework) => ONLY?.includes(framework.name) ?? true,
);

interface Run {
	instantiations: number;
	memory: number;
	check: number;
	total: number;
}

interface Program {
	title: string;
	size: number;
	config: string;
	runs: Run[];
	/** The first error, of a program that the checker refused. */
	failed?: string;
}

const programs: Program[] = [];
for (const framework of FRAMEWORKS) {
	for (const size of SIZES) {
		const dir = path.join(out, `${framework.name}-${size}`);
		mkdirSync(dir, { recursive: true });
		writeFileSync(path.join(dir, "app.ts"), framework.app(size));

		const add = (title: string, name: string, files: string[]) => {
			const config = path.join(dir, `${name}.json`);
			writeFileSync(
				config,
				JSON.stringify({
					extends: path.join(root, "tsconfig.json"),
					files,
					include: [],
				}),
			);
			programs.push({ title, size, config, runs: [] });
		};

		add(framework.title, "app", ["app.ts"]);
		for (const [file, client] of Object.entries(framework.clients)) {
			writeFileSync(path.join(dir, `${file}.ts`), client.code(size));
			add(`${framework.title}, ${client.title}`, file, [
				"app.ts",
				`${file}.ts`,
			]);
		}
	}
}

async function check(program: Program): Promise<void> {
	let stdout: string;
	try {
		({ stdout } = await exec(
			process.execPath,
			[tsc, "-p", program.config, "--extendedDiagnostics"],
			{ timeout: 300_000, maxBuffer: 1 << 26 },
		));
	} catch (error) {
		const failure = error as { stdout?: string; message: string };
		const first = (failure.stdout ?? "")
			.split("\n")
			.find((line) => line.includes("error TS"));
		program.failed = (first ?? failure.message).slice(0, 200);
		return;
	}

	const number = (label: string): number => {
		const line = new RegExp(`^${label}:\\s+([\\d.]+)`, "m").exec(stdout);
		if (!line) throw new Error(`No "${label}" in what tsc printed`);
		return Number(line[1]);
	};
	program.runs.push({
		instantiations: number("Instantiations"),
		memory: number("Memory used") / 1024,
		check: number("Check time"),
		total: number("Total time"),
	});
}

try {
	for (let round = 0; round < ROUNDS; round++) {
		for (const program of programs) {
			if (!program.failed) await check(program);
		}
	}
} finally {
	if (!KEEP) rmSync(out, { recursive: true, force: true });
}

console.log(
	`TypeScript ${version} on Node ${process.version}, ${ROUNDS} runs of each, in turn. Medians. Modules of ${GROUP} routes.`,
);

const titles = [...new Set(programs.map((program) => program.title))];

function table(
	heading: string,
	cell: (runs: Run[]) => string,
	failed = "failed",
): void {
	console.log(`\n${heading}\n`);
	console.log(`| | ${SIZES.map((size) => `${size} routes`).join(" | ")} |`);
	console.log(`| --- | ${SIZES.map(() => "---:").join(" | ")} |`);
	for (const title of titles) {
		const cells = SIZES.map((size) => {
			const program = programs.find(
				(program) => program.title === title && program.size === size,
			)!;
			return program.failed ? failed : cell(program.runs);
		});
		console.log(`| ${title} | ${cells.join(" | ")} |`);
	}
}

const of = (runs: Run[], key: keyof Run) => median(runs.map((run) => run[key]));

table("Checking, s:", (runs) => of(runs, "check").toFixed(2));
table("In all, s:", (runs) => of(runs, "total").toFixed(2));
table("Instantiations, in thousands:", (runs) =>
	Math.round(of(runs, "instantiations") / 1000).toLocaleString("en"),
);
table("Memory, MB:", (runs) => of(runs, "memory").toFixed(0));

const failures = programs.filter((program) => program.failed);
if (failures.length) {
	console.log("\nWhat failed:\n");
	for (const program of failures) {
		console.log(
			`- ${program.title}, ${program.size} routes: ${program.failed}`,
		);
	}
}
