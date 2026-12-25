import { runInNewContext } from "node:vm";
import { describe, expect, expectTypeOf, test } from "vitest";
import {
	defineComposer,
	type ProducedBy,
	type ResponseProtocol,
} from "./composer.ts";

class Typed<Status extends number = number> {
	// Keeps `Serialized` from being assignable to `Typed`.
	readonly typed = true;
	body: string;
	status: Status;

	constructor(body: string, status: Status) {
		this.body = body;
		this.status = status;
	}
}

class Serialized {
	body: string;
	status: number;
	headers: Record<string, string> = {};

	constructor(body: string, status: number) {
		this.body = body;
		this.status = status;
	}
}

let serializeCalls = 0;

const protocol: ResponseProtocol<Typed, Serialized> = {
	isTyped: (value) => value instanceof Typed,
	isSerialized: (value) => value instanceof Serialized,
	serialize(response) {
		serializeCalls++;
		if (response.body === "unserializable") {
			throw new Error("cannot serialize");
		}

		return new Serialized(response.body, response.status);
	},
	createErrorResponse: () => new Serialized("Internal Server Error", 500),
};

const chain = defineComposer(protocol);

function text<Status extends number = 200>(
	body: string,
	status: Status = 200 as Status,
): Typed<Status> {
	return new Typed(body, status);
}

function raw(body: string, status = 200): Serialized {
	return new Serialized(body, status);
}

type Base = { method: string };

const base: Base = { method: "GET" };

// Collects unhandled errors so that tests stay quiet and can assert on them.
function collector() {
	const errors: unknown[] = [];
	return {
		errors,
		options: {
			onUnhandledError(error: unknown) {
				errors.push(error);
			},
		},
	};
}

function check(fn: () => void) {
	void fn;
}

function producedBy<H>(handler: H) {
	void handler;
	return expectTypeOf<ProducedBy<H>>();
}

describe("type inference", () => {
	test("derive adds a property to the context", () => {
		check(() => {
			chain<Base>()
				.derive("bar", async () => 42)
				.createHandler((ctx) => {
					expectTypeOf(ctx.bar).toEqualTypeOf<number>();
					expectTypeOf(ctx.method).toEqualTypeOf<string>();
					throw "type test only";
				});
		});
	});

	test("decorate adds a property to the context", () => {
		check(() => {
			chain<Base>()
				.decorate("config", { x: 1 })
				.createHandler((ctx) => {
					expectTypeOf(ctx.config).toEqualTypeOf<{ x: number }>();
					throw "type test only";
				});
		});
	});

	test("a response returned from derive is not part of the value type", () => {
		check(() => {
			chain<Base>()
				.derive("user", (ctx) =>
					ctx.method === "GET" ? "alice" : text("no", 401),
				)
				.createHandler((ctx) => {
					expectTypeOf(ctx.user).toEqualTypeOf<string>();
					throw "type test only";
				});
		});
	});

	test("use() merges what the other chain provides", () => {
		check(() => {
			chain<Base>()
				.derive("bar", async () => 42)
				.use(chain().derive("foo", async () => "x"))
				.createHandler((ctx) => {
					expectTypeOf(ctx.foo).toEqualTypeOf<string>();
					expectTypeOf(ctx.bar).toEqualTypeOf<number>();
					throw "type test only";
				});
		});
	});

	test("a chain with an unmet requirement is rejected by use()", () => {
		check(() => {
			type CookieJar = { get(name: string): string | undefined };
			const session = chain<{ cookies: CookieJar }>().derive("session", (ctx) =>
				ctx.cookies.get("sid"),
			);

			// @ts-expect-error: the host's context has no `cookies`
			chain<Base>().use(session);

			chain<Base>()
				.derive("cookies", () => ({ get: () => "" }) as CookieJar)
				.use(session)
				.createHandler((ctx) => {
					expectTypeOf(ctx.session).toEqualTypeOf<string | undefined>();
					expectTypeOf(ctx.cookies).toEqualTypeOf<CookieJar>();
					throw "type test only";
				});
		});
	});

	test("a redefined key takes its new type from that point on", () => {
		check(() => {
			chain<Base>()
				.decorate("a", 1)
				.beforeHandler((ctx) => {
					expectTypeOf(ctx.a).toEqualTypeOf<number>();
				})
				.derive("a", () => "b")
				.createHandler((ctx) => {
					expectTypeOf(ctx.a).toEqualTypeOf<string>();
					throw "type test only";
				});
		});
	});

	test("a key of the host's context can be redefined", () => {
		check(() => {
			chain<Base>()
				.derive("method", () => 1)
				.createHandler((ctx) => {
					expectTypeOf(ctx.method).toEqualTypeOf<number>();
					throw "type test only";
				});
		});
	});

	test("use() lets the other chain redefine a key", () => {
		check(() => {
			chain<Base>()
				.derive("bar", () => 42)
				.use(chain().derive("bar", () => "text"))
				.createHandler((ctx) => {
					expectTypeOf(ctx.bar).toEqualTypeOf<string>();
					throw "type test only";
				});
		});
	});

	test("refine narrows and rejects an unrelated type", () => {
		check(() => {
			const built = chain<Base>().derive(
				"user",
				() => "alice" as string | null,
			);

			built
				.refine("user", (ctx) => ctx.user ?? text("no", 401))
				.createHandler((ctx) => {
					expectTypeOf(ctx.user).toEqualTypeOf<string>();
					throw "type test only";
				});

			// @ts-expect-error: number is not assignable to string | null
			built.refine("user", () => 42);

			// @ts-expect-error: there is no such key to refine
			built.refine("nope", () => 42);
		});
	});
});

describe("what has a then is waited for", () => {
	// Only a `then`, as the builder of a query has.
	interface Builder extends PromiseLike<string[]> {
		where(column: string): Builder;
	}

	const builder: Builder = {
		where: () => builder,
		then: (resolve, reject) => Promise.resolve(["a"]).then(resolve, reject),
	};

	// A class that says that it is a `Promise` and is none, which is how
	// some libraries declare the builder of a query.
	class Query implements Promise<string[]> {
		[Symbol.toStringTag] = "Query";

		then<A = string[], B = never>(
			resolve?: ((value: string[]) => A | PromiseLike<A>) | null,
			reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
		): Promise<A | B> {
			return Promise.resolve(["a"]).then(resolve, reject);
		}

		catch<B = never>(
			reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
		): Promise<string[] | B> {
			return this.then(undefined, reject);
		}

		finally(done?: (() => void) | null): Promise<string[]> {
			return Promise.resolve(["a"]).finally(done);
		}
	}

	// The least that can be waited for: a `then` that calls back and gives
	// nothing, where a promise's gives a promise.
	const later = <T>(value: T): Promise<T> =>
		({
			then(resolve: (value: T) => void) {
				resolve(value);
			},
		}) as unknown as Promise<T>;

	test("derive waits for it, and the types say what it resolves to", async () => {
		const handler = chain<Base>()
			.derive("users", () => builder)
			.derive("rows", () => new Query())
			.derive("count", () => Promise.resolve(1))
			.derive("either", (ctx) =>
				ctx.method === "GET" ? 1 : Promise.resolve("a"),
			)
			.createHandler((ctx) => {
				expectTypeOf(ctx.users).toEqualTypeOf<string[]>();
				expectTypeOf(ctx.rows).toEqualTypeOf<string[]>();
				expectTypeOf(ctx.count).toEqualTypeOf<number>();
				expectTypeOf(ctx.either).toEqualTypeOf<number | string>();

				// What the types say is what is there.
				expect(ctx.users).toEqual(["a"]);
				expect(ctx.rows).toEqual(["a"]);
				expect(ctx.count).toBe(1);
				expect(ctx.either).toBe(1);

				return raw("ok");
			});

		expect((await handler(base)).body).toBe("ok");
	});

	test("refine waits for it", async () => {
		const handler = chain<Base>()
			.decorate("users", ["x"])
			.refine("users", () => new Query())
			.createHandler((ctx) => raw(ctx.users.join()));

		expect((await handler(base)).body).toBe("a");
	});

	test("a response behind it is one that the chain can return", async () => {
		const no: PromiseLike<Typed<401>> = Promise.resolve(text("no", 401));
		const handler = chain<Base>()
			.derive("user", () => no)
			.createHandler(() => text("ok"));

		producedBy(handler).toEqualTypeOf<Typed<200> | Typed<401>>();
		expect((await handler(base)).status).toBe(401);
	});

	// An object with a `then` cannot be a value of the context as it is.
	test("a builder that is to stay one is given inside another object", async () => {
		const handler = chain<Base>()
			.derive("query", () => ({ builder }))
			.createHandler(async (ctx) => {
				expectTypeOf(ctx.query).toEqualTypeOf<{ builder: Builder }>();
				expect(ctx.query.builder).toBe(builder);
				return raw((await ctx.query.builder.where("name")).join());
			});

		expect((await handler(base)).body).toBe("a");
	});

	test("every hook waits for it, and the handler", async () => {
		const seen: string[] = [];
		const note = (word: string) => {
			seen.push(word);
		};

		const handler = chain<Base>()
			.beforeHandler(() => later(note("before")))
			.wrap(() => later({ afterHandler: () => later(note("wrap after")) }))
			.wrapDerive("one", () => later({ value: 1 }))
			.afterHandler((response) => later(text(response.body + "!")))
			.afterSerialization((response) => later(raw(response.body + "?")))
			.onCleanup(() => later(note("cleanup")))
			.createHandler((ctx) => later(text(`ok${ctx.one}`)));

		expect((await handler(base)).body).toBe("ok1!?");
		expect(seen).toEqual(["before", "wrap after", "cleanup"]);
	});

	test("one that fails is an error of the hook", async () => {
		const failing = {
			then(_resolve: unknown, reject: (reason: unknown) => void) {
				reject(new Error("no rows"));
			},
		} as unknown as Promise<string[]>;

		const handler = chain<Base>()
			.onError((error) => text((error as Error).message, 500))
			.derive("rows", () => failing)
			.createHandler(() => text("ok"));

		expect(await handler(base)).toMatchObject({ body: "no rows", status: 500 });
	});

	// As inside the sandbox of a test runner, where what the platform made
	// is no `Promise` of the realm that the test runs in.
	test("a promise of another realm is waited for", async () => {
		const elsewhere = runInNewContext("(value) => Promise.resolve(value)") as <
			T,
		>(
			value: T,
		) => Promise<T>;
		expect(elsewhere(1) instanceof Promise).toBe(false);

		const handler = chain<Base>()
			.derive("word", () => elsewhere("other"))
			.beforeHandler(() => elsewhere(undefined))
			.createHandler((ctx) => elsewhere(raw(ctx.word)));

		const result = handler(base);
		expect(result instanceof Promise).toBe(true);
		expect((await result).body).toBe("other");
	});

	// The run would wait; the types keep to `Promise`.
	test("where a hook answers, the types ask for a Promise", () => {
		const other: PromiseLike<void> = Promise.resolve();

		check(() => {
			// @ts-expect-error: only a `then`
			chain<Base>().beforeHandler(() => other);
			// @ts-expect-error: only a `then`
			chain<Base>().afterHandler(() => other);
			// @ts-expect-error: only a `then`
			chain<Base>().onError(() => other);
			// @ts-expect-error: only a `then`
			chain<Base>().wrap(() => other);
		});
	});
});

describe("response types", () => {
	test("every typed response the chain can return is collected", () => {
		check(() => {
			const handler = chain<Base>()
				.beforeHandler((ctx) => {
					if (ctx.method === "DELETE") return text("no", 405);
				})
				.derive("user", (ctx) =>
					ctx.method === "GET" ? "alice" : text("no", 401),
				)
				.refine("user", (ctx) =>
					ctx.user === "alice" ? ctx.user : text("no", 403),
				)
				.onError(() => text("oops", 500))
				.afterHandler(() => text("replaced", 202))
				.createHandler(() => text("ok"));

			producedBy(handler).toEqualTypeOf<
				| Typed<405>
				| Typed<401>
				| Typed<403>
				| Typed<500>
				| Typed<202>
				| Typed<200>
			>();
		});
	});

	test("an async hook contributes what it resolves to", () => {
		check(() => {
			const handler = chain<Base>()
				.beforeHandler(async (ctx) => {
					if (ctx.method === "DELETE") return text("no", 405);
				})
				.createHandler(async () => text("ok"));

			producedBy(handler).toEqualTypeOf<Typed<405> | Typed<200>>();
		});
	});

	test("a hook may answer directly in one branch and with a promise in another", () => {
		check(() => {
			const handler = chain<Base>()
				.beforeHandler((ctx) => {
					if (ctx.method === "DELETE") return text("no", 405);
					if (ctx.method === "PUT") return Promise.resolve(text("no", 409));
				})
				.onError((error) =>
					error instanceof TypeError
						? text("bad", 400)
						: Promise.resolve(text("oops", 500)),
				)
				.createHandler((ctx) =>
					ctx.method === "GET"
						? text("ok")
						: Promise.resolve(text("created", 201)),
				);

			producedBy(handler).toEqualTypeOf<
				| Typed<405>
				| Typed<409>
				| Typed<400>
				| Typed<500>
				| Typed<200>
				| Typed<201>
			>();
		});
	});

	test("a serialized response contributes nothing", () => {
		check(() => {
			const handler = chain<Base>()
				.beforeHandler(() => raw("cached"))
				.onError(() => raw("bad gateway", 502))
				.createHandler(() => raw("redirect", 302));

			producedBy(handler).toEqualTypeOf<never>();
		});
	});

	test("a wrap contributes its short-circuit and its hooks' responses", () => {
		check(() => {
			const handler = chain<Base>()
				.wrap((ctx) => {
					if (ctx.method === "DELETE") return text("early", 429);
					return {
						afterHandler: () => text("wrapped", 203),
						onError: () => text("oops", 502),
						afterSerialization(response) {
							expectTypeOf(response).toEqualTypeOf<Serialized>();
						},
					};
				})
				.createHandler(() => text("ok"));

			producedBy(handler).toEqualTypeOf<
				Typed<429> | Typed<203> | Typed<502> | Typed<200>
			>();
		});
	});

	test("use() adds what the other chain can return", () => {
		check(() => {
			const guard = chain().beforeHandler(() => {
				if (Math.random() > 0.5) return text("denied", 403);
			});
			const handler = chain<Base>()
				.use(guard)
				.createHandler(() => text("ok"));

			producedBy(handler).toEqualTypeOf<Typed<403> | Typed<200>>();
		});
	});

	test("afterHandler takes any typed response", () => {
		check(() => {
			chain<Base>().afterHandler((response) => {
				expectTypeOf(response).toEqualTypeOf<Typed>();
			});
		});
	});

	test("fork keeps the response types", () => {
		check(() => {
			const handler = chain<Base>()
				.beforeHandler(() => {
					if (Math.random() > 0.5) return text("denied", 403);
				})
				.fork()
				.createHandler(() => text("ok"));

			producedBy(handler).toEqualTypeOf<Typed<403> | Typed<200>>();
		});
	});
});

describe("request phase", () => {
	test("the handler runs and its response is serialized", async () => {
		const handler = chain<Base>().createHandler(() => text("hello"));
		const res = await handler(base);
		expect(res).toBeInstanceOf(Serialized);
		expect(res.status).toBe(200);
		expect(res.body).toBe("hello");
	});

	test("derive adds a property the handler can read", async () => {
		const handler = chain<Base>()
			.derive("greeting", () => "hi")
			.createHandler((ctx) => text(ctx.greeting));
		expect((await handler(base)).body).toBe("hi");
	});

	test("decorate attaches a static value", async () => {
		const handler = chain<Base>()
			.decorate("config", { x: 42 })
			.createHandler((ctx) => text(`x=${ctx.config.x}`));
		expect((await handler(base)).body).toBe("x=42");
	});

	test("an async derive resolves before the handler runs", async () => {
		const handler = chain<Base>()
			.derive("user", async () => "alice")
			.createHandler((ctx) => text(`hello ${ctx.user}`));
		expect((await handler(base)).body).toBe("hello alice");
	});

	test("the host's keys are visible to hooks and the handler", async () => {
		const handler = chain<Base>()
			.derive("upper", (ctx) => ctx.method.toUpperCase())
			.createHandler((ctx) => text(`${ctx.method}/${ctx.upper}`));
		expect((await handler({ method: "post" })).body).toBe("post/POST");
	});

	test("beforeHandler can short-circuit", async () => {
		let handlerCalled = false;
		const handler = chain<Base>()
			.beforeHandler(() => text("intercepted"))
			.createHandler(() => {
				handlerCalled = true;
				return text("never");
			});
		expect((await handler(base)).body).toBe("intercepted");
		expect(handlerCalled).toBe(false);
	});

	test("beforeHandler returning nothing falls through", async () => {
		const handler = chain<Base>()
			.beforeHandler(() => undefined)
			.createHandler(() => text("ok"));
		expect((await handler(base)).body).toBe("ok");
	});

	test("derive can short-circuit by returning a response", async () => {
		let handlerCalled = false;
		const handler = chain<Base>()
			.derive("user", () => text("denied", 401))
			.createHandler(() => {
				handlerCalled = true;
				return text("never");
			});
		const res = await handler(base);
		expect(res.status).toBe(401);
		expect(handlerCalled).toBe(false);
	});

	test("refine replaces the value in place", async () => {
		const handler = chain<Base>()
			.derive("user", () => "alice" as string | null)
			.refine("user", (ctx) => ctx.user ?? text("no", 401))
			.createHandler((ctx) => text(ctx.user.toUpperCase()));
		expect((await handler(base)).body).toBe("ALICE");
	});

	test("a handler that returns nothing is an error", async () => {
		const { errors, options } = collector();
		const handler = chain<Base>().createHandler(
			(() => undefined) as any,
			options,
		);
		const res = await handler(base);
		expect(res.status).toBe(500);
		expect(errors).toHaveLength(1);
		expect(String(errors[0])).toContain("did not return a response");
	});

	test.each([
		["an object", () => ({ id: 1 })],
		["an object", async () => ({ id: 1 })],
		["an array", () => [1]],
		["a string", () => "hello"],
		["a number", () => 1],
		["null", () => null],
	])("a handler that returns %s is an error that says so", async (what, fn) => {
		const { errors, options } = collector();
		const handler = chain<Base>().createHandler(fn as any, options);
		const res = await handler(base);
		expect(res.status).toBe(500);
		expect(errors).toHaveLength(1);
		expect(errors[0]).toBeInstanceOf(TypeError);
		expect(String(errors[0])).toContain(
			`A handler returned ${what}, which is not a response.`,
		);
	});

	test("a synchronous chain returns a value, not a promise", () => {
		const handler = chain<Base>()
			.derive("foo", () => 1)
			.afterHandler(() => {})
			.afterSerialization(() => {})
			.createHandler(() => text("sync"));
		const result = handler(base);
		expect(result).not.toBeInstanceOf(Promise);
		expect((result as Serialized).body).toBe("sync");
	});

	test("the object the host passes in is not changed", async () => {
		const host = { method: "GET" };
		const handler = chain<Base>()
			.derive("extra", () => 1)
			.derive("method", () => "changed")
			.createHandler((ctx) => text(ctx.method));
		expect((await handler(host)).body).toBe("changed");
		expect(host).toEqual({ method: "GET" });
	});

	test("a chain with more keys than V8's fast-property limit works", async () => {
		let built: any = chain<Base>();
		for (let i = 0; i < 40; i++) built = built.derive(`k${i}`, () => i);
		const handler = built.createHandler((ctx: any) =>
			text(String(ctx.k0 + ctx.k39)),
		);
		expect((await handler(base)).body).toBe("39");
	});
});

describe("typed response phase", () => {
	test("afterHandler can replace the response", async () => {
		const handler = chain<Base>()
			.afterHandler(() => text("replaced"))
			.createHandler(() => text("original"));
		expect((await handler(base)).body).toBe("replaced");
	});

	test("afterHandler receives the response and the context", async () => {
		const handler = chain<Base>()
			.decorate("suffix", "!")
			.afterHandler((response, ctx) => text(response.body + ctx.suffix))
			.createHandler(() => text("hi"));
		expect((await handler(base)).body).toBe("hi!");
	});

	test("afterHandler hooks run innermost first", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.afterHandler(() => {
				log.push("outer");
			})
			.afterHandler(() => {
				log.push("inner");
			})
			.createHandler(() => text("ok"));
		await handler(base);
		expect(log).toEqual(["inner", "outer"]);
	});

	test("afterHandler runs for a response from a short-circuit", async () => {
		const handler = chain<Base>()
			.afterHandler((response) => text(response.body + "+after"))
			.beforeHandler(() => text("early"))
			.createHandler(() => text("never"));
		expect((await handler(base)).body).toBe("early+after");
	});

	test("hooks registered after a short-circuit do not run", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.beforeHandler(() => text("early"))
			.afterHandler(() => {
				log.push("afterHandler");
			})
			.afterSerialization(() => {
				log.push("afterSerialization");
			})
			.createHandler(() => text("never"));
		await handler(base);
		expect(log).toEqual([]);
	});

	test("onError catches a handler error and recovers", async () => {
		const { errors, options } = collector();
		const handler = chain<Base>()
			.onError((error) => text(`recovered: ${(error as Error).message}`))
			.createHandler(() => {
				throw new Error("boom");
			}, options);
		expect((await handler(base)).body).toBe("recovered: boom");
		expect(errors).toEqual([]);
	});

	test("onError catches an async handler error", async () => {
		const handler = chain<Base>()
			.onError(() => text("recovered"))
			.createHandler(async () => {
				throw new Error("boom");
			});
		expect((await handler(base)).body).toBe("recovered");
	});

	test("onError returning nothing leaves the error for the next one", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.onError(() => {
				log.push("outer");
				return text("outer recovered");
			})
			.onError(() => {
				log.push("inner");
			})
			.createHandler(() => {
				throw new Error("boom");
			});
		expect((await handler(base)).body).toBe("outer recovered");
		expect(log).toEqual(["inner", "outer"]);
	});

	test("onError does not see errors from hooks registered before it", async () => {
		const { errors, options } = collector();
		let called = false;
		const handler = chain<Base>()
			.beforeHandler(() => {
				throw new Error("early");
			})
			.onError(() => {
				called = true;
				return text("recovered");
			})
			.createHandler(() => text("never"), options);
		expect((await handler(base)).status).toBe(500);
		expect(called).toBe(false);
		expect(errors).toHaveLength(1);
	});

	test("afterHandler is skipped while there is an error", async () => {
		const { options } = collector();
		let called = false;
		const handler = chain<Base>()
			.afterHandler(() => {
				called = true;
			})
			.createHandler(() => {
				throw new Error("boom");
			}, options);
		await handler(base);
		expect(called).toBe(false);
	});

	test("afterHandler runs on a response that onError recovered", async () => {
		const handler = chain<Base>()
			.afterHandler((response) => text(response.body + "+after"))
			.onError(() => text("recovered"))
			.createHandler(() => {
				throw new Error("boom");
			});
		expect((await handler(base)).body).toBe("recovered+after");
	});

	test("an error thrown by afterHandler reaches an outer onError", async () => {
		const handler = chain<Base>()
			.onError(() => text("caught"))
			.afterHandler(() => {
				throw new Error("oops");
			})
			.createHandler(() => text("ok"));
		expect((await handler(base)).body).toBe("caught");
	});

	test("an error thrown by onError replaces the error", async () => {
		const { errors, options } = collector();
		const handler = chain<Base>()
			.onError(() => {
				throw new Error("second");
			})
			.createHandler(() => {
				throw new Error("first");
			}, options);
		expect((await handler(base)).status).toBe(500);
		expect(errors.map((e) => (e as Error).message)).toEqual(["second"]);
	});
});

describe("wrap", () => {
	test("shares state across phases through the closure", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.wrap((ctx) => {
				const id = "abc123";
				log.push(`pre:${id}:${ctx.method}`);
				return {
					afterHandler() {
						log.push(`post:${id}`);
					},
					afterSerialization(response) {
						response.headers["x-request-id"] = id;
					},
				};
			})
			.createHandler(() => text("ok"));
		const res = await handler(base);
		expect(log).toEqual(["pre:abc123:GET", "post:abc123"]);
		expect(res.headers["x-request-id"]).toBe("abc123");
	});

	test("can short-circuit by returning a response", async () => {
		let handlerCalled = false;
		const handler = chain<Base>()
			.wrap(() => text("from-wrap"))
			.createHandler(() => {
				handlerCalled = true;
				return text("never");
			});
		expect((await handler(base)).body).toBe("from-wrap");
		expect(handlerCalled).toBe(false);
	});

	test("its onError recovers from a handler error", async () => {
		const handler = chain<Base>()
			.wrap(() => ({ onError: () => text("wrap-caught") }))
			.createHandler(() => {
				throw new Error("boom");
			});
		expect((await handler(base)).body).toBe("wrap-caught");
	});

	test("an async wrap works", async () => {
		const handler = chain<Base>()
			.wrap(async () => ({
				afterHandler: (response: Typed) => text(response.body + "+wrap"),
			}))
			.createHandler(() => text("ok"));
		expect((await handler(base)).body).toBe("ok+wrap");
	});

	test("returning nothing registers no hooks", async () => {
		const handler = chain<Base>()
			.wrap(() => {})
			.createHandler(() => text("ok"));
		expect((await handler(base)).body).toBe("ok");
	});

	test("hooks from one request do not leak into the next", async () => {
		let first = true;
		const handler = chain<Base>()
			.wrap(() => {
				if (!first) return;
				first = false;
				return { afterHandler: () => text("wrapped") };
			})
			.createHandler(() => text("plain"));
		expect((await handler(base)).body).toBe("wrapped");
		expect((await handler(base)).body).toBe("plain");
	});
});

describe("wrapDerive and wrapRefine", () => {
	test("wrapDerive defines a key and returns hooks", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.wrapDerive("timer", (ctx) => {
				const started = `started:${ctx.method}`;
				return {
					value: { label: "t1" },
					afterHandler(response) {
						expectTypeOf(response).toEqualTypeOf<Typed>();
						log.push(`afterHandler:${started}`);
					},
					afterSerialization(response) {
						response.headers["x-timer"] = started;
					},
				};
			})
			.createHandler((ctx) => {
				expectTypeOf(ctx.timer).toEqualTypeOf<{ label: string }>();
				return text(ctx.timer.label);
			});
		const res = await handler(base);
		expect(res.body).toBe("t1");
		expect(res.headers["x-timer"]).toBe("started:GET");
		expect(log).toEqual(["afterHandler:started:GET"]);
	});

	test("an async wrapDerive works", async () => {
		const handler = chain<Base>()
			.wrapDerive("user", async () => ({
				value: "alice",
				afterHandler: (response: Typed) => text(response.body + "+wrap"),
			}))
			.createHandler((ctx) => text(ctx.user));
		expect((await handler(base)).body).toBe("alice+wrap");
	});

	test("can short-circuit by returning a response", async () => {
		let hookCalled = false;
		const handler = chain<Base>()
			.wrapDerive("user", (ctx) => {
				if (ctx.method === "GET") return text("denied", 401);
				return {
					value: "alice",
					afterHandler() {
						hookCalled = true;
					},
				};
			})
			.createHandler((ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<string>();
				return text("never");
			});
		producedBy(handler).toEqualTypeOf<Typed<401> | Typed<200>>();
		const res = await handler(base);
		expect(res.status).toBe(401);
		expect(hookCalled).toBe(false);
	});

	test("its onError recovers from a handler error", async () => {
		const handler = chain<Base>()
			.wrapDerive("user", () => ({
				value: "alice",
				onError: () => text("wrap-caught", 500),
			}))
			.createHandler((ctx) => {
				throw new Error(ctx.user);
			});
		producedBy(handler).toEqualTypeOf<Typed<500>>();
		expect((await handler(base)).body).toBe("wrap-caught");
	});

	test("a redefining wrapDerive keeps the old value in its closure", async () => {
		const seen: unknown[] = [];
		const handler = chain<Base>()
			.decorate("user", "alice")
			.afterHandler((_response, ctx) => {
				seen.push(`outer:${ctx.user}`);
			})
			.wrapDerive("user", (ctx) => ({
				value: 42,
				// Asynchronous, so that the pass continues from a promise.
				async afterHandler() {
					seen.push(`wrap:${ctx.user}`);
				},
			}))
			.afterHandler((_response, ctx) => {
				seen.push(`inner:${ctx.user}`);
			})
			.createHandler((ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<number>();
				return text(String(ctx.user));
			});
		expect((await handler(base)).body).toBe("42");
		expect(seen).toEqual(["inner:42", "wrap:alice", "outer:alice"]);
	});

	test("without a redefinition wrapDerive does not copy", async () => {
		const ctxs: unknown[] = [];
		const handler = chain<Base>()
			.beforeHandler((ctx) => {
				ctxs.push(ctx);
			})
			.wrapDerive("user", () => ({ value: "alice" }))
			.createHandler((ctx) => {
				ctxs.push(ctx);
				return text("ok");
			});
		await handler(base);
		expect(ctxs[1]).toBe(ctxs[0]);
	});

	test("wrapRefine narrows a key and never copies", async () => {
		const ctxs: unknown[] = [];
		const log: string[] = [];
		const handler = chain<Base>()
			.derive("user", (): string | undefined => "alice")
			.beforeHandler((ctx) => {
				ctxs.push(ctx);
			})
			.wrapRefine("user", (ctx) => {
				if (ctx.user === undefined) return text("denied", 401);
				const user = ctx.user;
				return {
					value: user,
					afterSerialization() {
						log.push(`served:${user}`);
					},
				};
			})
			.createHandler((ctx) => {
				expectTypeOf(ctx.user).toEqualTypeOf<string>();
				ctxs.push(ctx);
				return text(ctx.user);
			});
		producedBy(handler).toEqualTypeOf<Typed<401> | Typed<200>>();
		expect((await handler(base)).body).toBe("alice");
		expect(ctxs[1]).toBe(ctxs[0]);
		expect(log).toEqual(["served:alice"]);
	});

	test("wrapRefine cannot give a key an unrelated type", () => {
		check(() => {
			const built = chain<Base>().decorate("user", "alice");

			// @ts-expect-error: a number is not assignable to the key's type
			built.wrapRefine("user", () => ({ value: 42 }));

			// @ts-expect-error: the key does not exist
			built.wrapRefine("nobody", () => ({ value: "alice" }));
		});
	});

	test("returning nothing is an error", async () => {
		const { errors, options } = collector();
		const handler = chain<Base>()
			// @ts-expect-error: a value or a response is required
			.wrapDerive("user", () => {})
			.createHandler(() => text("never"), options);
		expect((await handler(base)).status).toBe(500);
		expect(errors).toHaveLength(1);
	});

	test("hooks from one request do not leak into the next", async () => {
		let first = true;
		const handler = chain<Base>()
			.wrapDerive("user", () => {
				if (!first) return { value: "bob" };
				first = false;
				return { value: "alice", afterHandler: () => text("wrapped") };
			})
			.createHandler((ctx) => text(ctx.user));
		expect((await handler(base)).body).toBe("wrapped");
		expect((await handler(base)).body).toBe("bob");
	});
});

describe("serialized response phase", () => {
	test("afterSerialization can change the serialized response", async () => {
		const handler = chain<Base>()
			.afterSerialization((response) => {
				response.headers["x-test"] = "yes";
			})
			.createHandler(() => text("ok"));
		expect((await handler(base)).headers["x-test"]).toBe("yes");
	});

	test("afterSerialization can replace the serialized response", async () => {
		const handler = chain<Base>()
			.afterSerialization(() => raw("replaced", 201))
			.createHandler(() => text("ok"));
		const res = await handler(base);
		expect(res.body).toBe("replaced");
		expect(res.status).toBe(201);
	});

	test("afterSerialization runs on the error response too", async () => {
		const { options } = collector();
		const handler = chain<Base>()
			.afterSerialization((response) => {
				response.headers["x-seen"] = "true";
			})
			.createHandler(() => {
				throw new Error("boom");
			}, options);
		const res = await handler(base);
		expect(res.status).toBe(500);
		expect(res.headers["x-seen"]).toBe("true");
	});

	test("hooks and wrap hooks interleave, innermost first", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.afterSerialization(() => {
				log.push("A");
			})
			.wrap(() => ({
				afterSerialization() {
					log.push("B");
				},
			}))
			.afterSerialization(() => {
				log.push("C");
			})
			.createHandler(() => text("ok"));
		await handler(base);
		expect(log).toEqual(["C", "B", "A"]);
	});

	test("an async afterSerialization works", async () => {
		const handler = chain<Base>()
			.afterSerialization(async (response) => {
				response.headers["x-outer"] = response.headers["x-inner"] ?? "none";
			})
			.afterSerialization(async (response) => {
				response.headers["x-inner"] = "set";
			})
			.createHandler(() => text("ok"));
		expect((await handler(base)).headers["x-outer"]).toBe("set");
	});

	test("a throw in the serialize step becomes the error response", async () => {
		const { errors, options } = collector();
		let onErrorCalled = false;
		const handler = chain<Base>()
			.afterSerialization((response) => {
				response.headers["x-cors"] = "yes";
			})
			.onError(() => {
				onErrorCalled = true;
			})
			.createHandler(() => text("unserializable"), options);
		const res = await handler(base);
		expect(res.status).toBe(500);
		expect(res.headers["x-cors"]).toBe("yes");
		expect(onErrorCalled).toBe(false);
		expect(errors.map((e) => (e as Error).message)).toEqual([
			"cannot serialize",
		]);
	});

	test("a throw in afterSerialization becomes the error response, which still passes through the outer hooks", async () => {
		const { errors, options } = collector();
		let onErrorCalled = false;
		const handler = chain<Base>()
			.onError(() => {
				onErrorCalled = true;
			})
			.afterSerialization((response) => {
				response.headers["x-cors"] = "yes";
			})
			.afterSerialization(() => {
				throw new Error("cache down");
			})
			.createHandler(() => text("ok"), options);
		const res = await handler(base);
		expect(res.status).toBe(500);
		expect(res.headers["x-cors"]).toBe("yes");
		expect(onErrorCalled).toBe(false);
		expect(errors.map((e) => (e as Error).message)).toEqual(["cache down"]);
	});

	test("a rejection in an async afterSerialization is handled the same way", async () => {
		const { errors, options } = collector();
		const handler = chain<Base>()
			.afterSerialization((response) => {
				response.headers["x-cors"] = "yes";
			})
			.afterSerialization(async () => {
				throw new Error("cache down");
			})
			.createHandler(() => text("ok"), options);
		const res = await handler(base);
		expect(res.status).toBe(500);
		expect(res.headers["x-cors"]).toBe("yes");
		expect(errors).toHaveLength(1);
	});

	test("a hook that survives its own failure keeps the response", async () => {
		const { errors, options } = collector();
		const handler = chain<Base>()
			.afterSerialization(() => {
				try {
					throw new Error("cache down");
				} catch {
					// Fail open: keep the response.
				}
			})
			.createHandler(() => text("ok"), options);
		expect((await handler(base)).body).toBe("ok");
		expect(errors).toEqual([]);
	});
});

describe("bypassing serialization", () => {
	test("a serialized response from the handler skips serialize and the outer afterHandler hooks", async () => {
		let afterHandlerCalled = false;
		const handler = chain<Base>()
			.afterSerialization((response) => {
				response.headers["x-seen"] = "true";
			})
			.afterHandler(() => {
				afterHandlerCalled = true;
			})
			.createHandler(() => raw("redirect", 302));
		const before = serializeCalls;
		const res = await handler(base);
		expect(res.status).toBe(302);
		expect(res.headers["x-seen"]).toBe("true");
		expect(afterHandlerCalled).toBe(false);
		expect(serializeCalls).toBe(before);
	});

	test("a serialized response from beforeHandler does the same", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.afterSerialization(() => {
				log.push("outer afterSerialization");
			})
			.afterHandler(() => {
				log.push("outer afterHandler");
			})
			.beforeHandler(() => raw("cached"))
			.afterSerialization(() => {
				log.push("inner afterSerialization");
			})
			.createHandler(() => text("never"));
		expect((await handler(base)).body).toBe("cached");
		expect(log).toEqual(["outer afterSerialization"]);
	});

	test("a serialized response from afterHandler skips the outer afterHandler hooks", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.afterSerialization(() => {
				log.push("afterSerialization");
			})
			.afterHandler(() => {
				log.push("outer afterHandler");
			})
			.afterHandler((response) => raw(`<x>${response.body}</x>`))
			.createHandler(() => text("ok"));
		expect((await handler(base)).body).toBe("<x>ok</x>");
		expect(log).toEqual(["afterSerialization"]);
	});

	test("a serialized response from onError recovers and skips the outer afterHandler hooks", async () => {
		const { errors, options } = collector();
		const log: string[] = [];
		const handler = chain<Base>()
			.afterSerialization(() => {
				log.push("afterSerialization");
			})
			.afterHandler(() => {
				log.push("outer afterHandler");
			})
			.onError(() => raw("bad gateway", 502))
			.createHandler(() => {
				throw new Error("boom");
			}, options);
		expect((await handler(base)).status).toBe(502);
		expect(log).toEqual(["afterSerialization"]);
		expect(errors).toEqual([]);
	});

	test("a serialized response from a wrap hook does the same", async () => {
		let afterHandlerCalled = false;
		const handler = chain<Base>()
			.afterHandler(() => {
				afterHandlerCalled = true;
			})
			.wrap(() => ({ afterHandler: () => raw("from wrap") }))
			.createHandler(() => text("ok"));
		expect((await handler(base)).body).toBe("from wrap");
		expect(afterHandlerCalled).toBe(false);
	});
});

describe("redefining a key", () => {
	test("earlier return-path hooks keep the value they had", async () => {
		const seen: Record<string, unknown> = {};
		const handler = chain<Base>()
			.decorate("user", "alice")
			.afterSerialization((_response, ctx) => {
				seen.afterSerialization = ctx.user;
			})
			.afterHandler((_response, ctx) => {
				seen.afterHandler = ctx.user;
			})
			.onError(() => {})
			.derive("user", () => 42)
			.afterHandler((_response, ctx) => {
				seen.innerAfterHandler = ctx.user;
			})
			.afterSerialization((_response, ctx) => {
				seen.innerAfterSerialization = ctx.user;
			})
			.createHandler((ctx) => {
				seen.handler = ctx.user;
				return text("ok");
			});
		await handler(base);
		expect(seen).toEqual({
			handler: 42,
			innerAfterHandler: 42,
			innerAfterSerialization: 42,
			afterHandler: "alice",
			afterSerialization: "alice",
		});
	});

	test("an earlier onError keeps the value it had", async () => {
		let seen: unknown;
		const handler = chain<Base>()
			.decorate("user", "alice")
			.onError((_error, ctx) => {
				seen = ctx.user;
				return text("recovered");
			})
			.decorate("user", 42)
			.createHandler(() => {
				throw new Error("boom");
			});
		await handler(base);
		expect(seen).toBe("alice");
	});

	test("an earlier wrap keeps the value it had in its closure", async () => {
		let seen: unknown;
		const handler = chain<Base>()
			.decorate("user", "alice")
			.wrap((ctx) => ({
				afterSerialization() {
					seen = ctx.user;
				},
			}))
			.derive("user", () => 42)
			.createHandler((ctx) => text(String(ctx.user)));
		expect((await handler(base)).body).toBe("42");
		expect(seen).toBe("alice");
	});

	test("an async derive isolates the same way", async () => {
		const seen: unknown[] = [];
		const handler = chain<Base>()
			.decorate("user", "alice")
			.afterHandler((_response, ctx) => {
				seen.push(ctx.user);
			})
			.derive("user", async () => 42)
			.afterHandler((_response, ctx) => {
				seen.push(ctx.user);
			})
			.createHandler((ctx) => text(String(ctx.user)));
		expect((await handler(base)).body).toBe("42");
		expect(seen).toEqual([42, "alice"]);
	});

	test("several redefinitions each keep their own value", async () => {
		const seen: unknown[] = [];
		const handler = chain<Base>()
			.decorate("v", 1)
			.afterSerialization((_response, ctx) => {
				seen.push(ctx.v);
			})
			.decorate("v", 2)
			.afterSerialization((_response, ctx) => {
				seen.push(ctx.v);
			})
			.decorate("v", 3)
			.afterSerialization((_response, ctx) => {
				seen.push(ctx.v);
			})
			.createHandler((ctx) => text(String(ctx.v)));
		expect((await handler(base)).body).toBe("3");
		expect(seen).toEqual([3, 2, 1]);
	});

	test("keys added after a redefinition are visible further in", async () => {
		const handler = chain<Base>()
			.decorate("user", "alice")
			.afterHandler(() => {})
			.decorate("user", 42)
			.decorate("extra", "x")
			.createHandler((ctx) => text(`${ctx.user}/${ctx.extra}/${ctx.method}`));
		expect((await handler(base)).body).toBe("42/x/GET");
	});

	test("a closure created by an earlier derive keeps the value it had", async () => {
		const handler = chain<Base>()
			.decorate("session", { userId: 1 })
			.derive("getUser", (ctx) => () => `user#${ctx.session.userId}`)
			.derive("session", () => "an-opaque-token")
			.createHandler((ctx) => text(`${ctx.getUser()}/${ctx.session}`));
		expect((await handler(base)).body).toBe("user#1/an-opaque-token");
	});

	test("a context kept by an earlier beforeHandler keeps the value it had", async () => {
		let kept: { user: string } | undefined;
		const handler = chain<Base>()
			.decorate("user", "alice")
			.beforeHandler((ctx) => {
				kept = ctx;
			})
			.decorate("user", 42)
			.createHandler((ctx) => text(String(ctx.user)));
		expect((await handler(base)).body).toBe("42");
		expect(kept!.user).toBe("alice");
	});

	test("a redefining derive is given the old value and starts a new context", async () => {
		const seen: unknown[] = [];
		const handler = chain<Base>()
			.decorate("n", 1)
			.beforeHandler((ctx) => {
				seen.push(ctx);
			})
			.derive("n", (ctx) => {
				seen.push(ctx);
				return String(ctx.n + 1);
			})
			.createHandler((ctx) => {
				seen.push(ctx);
				return text(ctx.n);
			});
		expect((await handler(base)).body).toBe("2");
		expect(seen[0]).toBe(seen[1]);
		expect(seen[1]).not.toBe(seen[2]);
		expect((seen[0] as { n: number }).n).toBe(1);
	});

	test("the context is not copied when no hook has received it", async () => {
		const contexts: unknown[] = [];
		const handler = chain<Base>()
			.decorate("user", "alice")
			.decorate("user", 42)
			.createHandler(
				(ctx) => {
					contexts.push(ctx);
					return text(String(ctx.user));
				},
				{ baseKeys: ["method"] },
			);
		const ctx = handler.createContext();
		ctx.method = "GET";
		expect((await handler.run(ctx)).body).toBe("42");
		expect(contexts[0]).toBe(ctx);
	});

	test("the context is copied once per redefinition, not per later key", async () => {
		const contexts: unknown[] = [];
		const handler = chain<Base>()
			.decorate("user", "alice")
			.beforeHandler(() => {})
			.decorate("user", 42)
			.decorate("user", 43)
			.beforeHandler((ctx) => {
				contexts.push(ctx);
			})
			.derive("extra", () => 1)
			.createHandler((ctx) => {
				contexts.push(ctx);
				return text(String(ctx.user));
			});
		expect((await handler(base)).body).toBe("43");
		expect(contexts[0]).toBe(contexts[1]);
	});

	test("refine never copies the context", async () => {
		const contexts: unknown[] = [];
		const handler = chain<Base>()
			.derive("user", () => "alice" as string | null)
			.afterHandler((_response, ctx) => {
				contexts.push(ctx);
			})
			.refine("user", (ctx) => ctx.user ?? text("no", 401))
			.createHandler((ctx) => {
				contexts.push(ctx);
				return text("ok");
			});
		await handler(base);
		expect(contexts[0]).toBe(contexts[1]);
	});

	test("the handler for unhandled errors keeps the host's own keys", async () => {
		let seen: unknown;
		const handler = chain<Base>()
			.derive("method", () => 42)
			.createHandler(
				() => {
					throw new Error("boom");
				},
				{
					onUnhandledError(_error, ctx) {
						seen = ctx.method;
					},
				},
			);
		await handler(base);
		expect(seen).toBe("GET");
	});
});

describe("unhandled errors", () => {
	test("an error nothing handled is reported once, with the context", async () => {
		const reports: [unknown, Base][] = [];
		const handler = chain<Base>().createHandler(
			() => {
				throw new Error("boom");
			},
			{
				onUnhandledError(error, ctx) {
					reports.push([error, ctx]);
				},
			},
		);
		const res = await handler(base);
		expect(res.status).toBe(500);
		expect(reports).toHaveLength(1);
		expect((reports[0]![0] as Error).message).toBe("boom");
		expect(reports[0]![1].method).toBe("GET");
	});

	test("a reporter that throws does not break the response", async () => {
		const handler = chain<Base>().createHandler(
			() => {
				throw new Error("boom");
			},
			{
				onUnhandledError() {
					throw new Error("reporter is broken");
				},
			},
		);
		expect((await handler(base)).status).toBe(500);
	});
});

describe("an error that the protocol expects", () => {
	class Gone extends Error {}

	const quiet = defineComposer<Typed, Serialized>({
		...protocol,
		expected: (error, ctx: { tolerant?: boolean }) =>
			error instanceof Gone && ctx.tolerant === true,
		createErrorResponse: (error, ctx: { tolerant?: boolean }) =>
			new Serialized(
				"Internal Server Error",
				error instanceof Gone && ctx.tolerant ? 499 : 500,
			),
	});

	function handlerFor(reported: unknown[]) {
		const seen: string[] = [];
		const handler = quiet<{ tolerant?: boolean; throws?: "late" }>()
			.onError(() => {
				seen.push("onError");
			})
			.onCleanup(() => {
				seen.push("cleanup");
			})
			.afterSerialization((_response, ctx) => {
				if (ctx.throws === "late") throw new Gone("late");
			})
			.createHandler(
				() => {
					throw new Gone("gone");
				},
				{ onUnhandledError: (error) => reported.push(error) },
			);
		return { handler, seen };
	}

	test("is not reported, and the hooks run as for any error", async () => {
		const reported: unknown[] = [];
		const { handler, seen } = handlerFor(reported);

		const response = await handler({ tolerant: true });
		expect(response.status).toBe(499);
		expect(seen).toEqual(["onError", "cleanup"]);
		expect(reported).toEqual([]);
	});

	test("is asked with the context that the run started with", async () => {
		const reported: unknown[] = [];
		const { handler } = handlerFor(reported);

		const response = await handler({});
		expect(response.status).toBe(500);
		expect(reported).toHaveLength(1);
		expect(reported[0]).toBeInstanceOf(Gone);
	});

	test("is not reported either when a hook of the serialized response throws it", async () => {
		const reported: unknown[] = [];
		const { handler } = handlerFor(reported);

		const response = await handler({ tolerant: true, throws: "late" });
		expect(response.status).toBe(499);
		expect(reported).toEqual([]);
	});
});

describe("the `onUnhandledError` that a run is given", () => {
	const throwing = () => {
		throw new Error("boom");
	};

	test("is what the run reports to when the handler has none of its own", async () => {
		const reports: [unknown, Base][] = [];
		const handler = chain<Base>().createHandler(throwing, {
			baseKeys: ["method"],
		});
		expect(handler.onUnhandledError).toBeUndefined();

		const ctx = handler.createContext();
		ctx.method = "GET";
		const res = await handler.run(ctx, (error, ctx) => {
			reports.push([error, ctx]);
		});
		expect(res.status).toBe(500);
		expect(reports).toHaveLength(1);
		expect((reports[0]![0] as Error).message).toBe("boom");
		expect(reports[0]![1]).toBe(ctx);
	});

	test("is left alone when the handler has one", async () => {
		const own: unknown[] = [];
		const given: unknown[] = [];
		const onUnhandledError = (error: unknown) => {
			own.push(error);
		};
		const handler = chain<Base>().createHandler(throwing, {
			baseKeys: ["method"],
			onUnhandledError,
		});
		expect(handler.onUnhandledError).toBe(onUnhandledError);

		const ctx = handler.createContext();
		ctx.method = "GET";
		await handler.run(ctx, (error) => {
			given.push(error);
		});
		expect(own).toHaveLength(1);
		expect(given).toEqual([]);
	});
});

describe("use and fork", () => {
	test("the other chain's hooks apply", async () => {
		const greet = chain().derive("greeting", () => "hola");
		const handler = chain<Base>()
			.use(greet)
			.createHandler((ctx) => text(ctx.greeting));
		expect((await handler(base)).body).toBe("hola");
	});

	test("the other chain's return-path hooks see what it derived", async () => {
		const stash = chain()
			.derive("token", () => "abc")
			.afterSerialization((response: Serialized, ctx) => {
				response.headers["x-token"] = ctx.token;
			});
		const handler = chain<Base>()
			.use(stash)
			.createHandler(() => text("ok"));
		expect((await handler(base)).headers["x-token"]).toBe("abc");
	});

	test("use() takes a snapshot of the other chain", async () => {
		const other = chain().decorate("a", 1);
		const built = chain<Base>().use(other);
		other.beforeHandler(() => text("added later"));
		const handler = built.createHandler((ctx) => text(String(ctx.a)));
		expect((await handler(base)).body).toBe("1");
	});

	test("a chain used twice isolates a key it redefines", async () => {
		const seen: unknown[] = [];
		const counter = (value: number) =>
			chain()
				.decorate("n", value)
				.afterHandler((_response: Typed, ctx) => {
					seen.push(ctx.n);
				});
		const handler = chain<Base>()
			.use(counter(1))
			.use(counter(2))
			.createHandler((ctx) => text(String(ctx.n)));
		expect((await handler(base)).body).toBe("2");
		expect(seen).toEqual([2, 1]);
	});

	test("a fork and its original do not affect each other", async () => {
		const original = chain<Base>().decorate("a", 1);
		const fork = original.fork().decorate("b", 2);
		original.beforeHandler(() => text("original only"));

		const forked = fork.createHandler((ctx) => text(`${ctx.a}/${ctx.b}`));
		expect((await forked(base)).body).toBe("1/2");

		const plain = original.createHandler(() => text("never"));
		expect((await plain(base)).body).toBe("original only");
	});
});

describe("filling the context in place", () => {
	test("createContext and run avoid copying the host's object", async () => {
		const contexts: unknown[] = [];
		const handler = chain<Base>()
			.derive("upper", (ctx) => ctx.method.toUpperCase())
			.createHandler(
				(ctx) => {
					contexts.push(ctx);
					return text(ctx.upper);
				},
				{ baseKeys: ["method"] },
			);

		const ctx = handler.createContext();
		expect(Object.keys(ctx)).toEqual(["method", "upper"]);
		ctx.method = "put";
		expect((await handler.run(ctx)).body).toBe("PUT");
		expect(contexts[0]).toBe(ctx);
	});

	test("each context is independent", async () => {
		const handler = chain<Base>()
			.derive("upper", (ctx) => ctx.method.toUpperCase())
			.createHandler((ctx) => text(ctx.upper), { baseKeys: ["method"] });

		const a = handler.createContext();
		const b = handler.createContext();
		a.method = "a";
		b.method = "b";
		expect((await handler.run(a)).body).toBe("A");
		expect((await handler.run(b)).body).toBe("B");
	});

	test("createContext needs the handler to know the host's keys", () => {
		const handler = chain<Base>().createHandler(() => text("ok"));
		expect(() => handler.createContext()).toThrow("baseKeys");
		expect(() => handler.createContext()).toThrow("prepare()");
	});

	test("a host says its keys with prepare", async () => {
		const handler = chain<Base>()
			.derive("upper", (ctx) => ctx.method.toUpperCase())
			.createHandler((ctx) => text(ctx.upper));

		handler.prepare(["method"]);
		const ctx = handler.createContext();
		expect(Object.keys(ctx)).toEqual(["method", "upper"]);
		ctx.method = "put";
		expect((await handler.run(ctx)).body).toBe("PUT");
		// The other way in still works.
		expect((await handler({ method: "get" })).body).toBe("GET");
	});

	test("prepare does nothing when the handler knows its keys already", async () => {
		const withOption = chain<Base & { extra?: number }>().createHandler(
			(ctx) => text(Object.keys(ctx).join()),
			{ baseKeys: ["method", "extra"] },
		);
		withOption.prepare(["method"]);
		expect((await withOption.run(withOption.createContext())).body).toBe(
			"method,extra",
		);

		// Also when it learnt them from a first request.
		const lazy = chain<Base & { extra?: number }>().createHandler((ctx) =>
			text(Object.keys(ctx).join()),
		);
		await lazy({ method: "get", extra: 1 });
		lazy.prepare(["method"]);
		expect((await lazy.run(lazy.createContext())).body).toBe("method,extra");
	});

	test("a redefined host key is isolated when baseKeys is given", async () => {
		let seen: unknown;
		const handler = chain<Base>()
			.afterHandler((_response, ctx) => {
				seen = ctx.method;
			})
			.derive("method", () => 42)
			.createHandler((ctx) => text(String(ctx.method)), {
				baseKeys: ["method"],
			});
		const ctx = handler.createContext();
		ctx.method = "GET";
		expect((await handler.run(ctx)).body).toBe("42");
		expect(seen).toBe("GET");
	});
});

describe("a typed response that serializes into itself", () => {
	class Raw<Status extends number = number> {
		body: string | null;
		status: Status;
		headers: Record<string, string> = {};

		constructor(body: string | null, status: Status) {
			this.body = body;
			this.status = status;
		}
	}

	// Typed, and also a `Raw`: `serialize` fills in the body and returns the
	// same object.
	class Json<T, Status extends number = number> extends Raw<Status> {
		data: T;

		constructor(data: T, status: Status) {
			super(null, status);
			this.data = data;
		}

		serialize(): this {
			this.body = JSON.stringify(this.data);
			return this;
		}
	}

	const chain = defineComposer<Json<unknown>, Raw>({
		isTyped: (value) => value instanceof Json,
		isSerialized: (value) => value instanceof Raw,
		serialize: (response) => response.serialize(),
		createErrorResponse: () => new Raw("Internal Server Error", 500),
	});

	function json<T, Status extends number = 200>(
		data: T,
		status: Status = 200 as Status,
	): Json<T, Status> {
		return new Json(data, status);
	}

	test("the handler's response is serialized in place", async () => {
		const response = json({ a: 1 });
		let seen: unknown;
		const handler = chain<Base>()
			.afterHandler((typed) => {
				seen = typed.data;
			})
			.createHandler(() => response);
		const result = await handler(base);
		expect(result).toBe(response);
		expect(result.body).toBe('{"a":1}');
		expect(seen).toEqual({ a: 1 });
	});

	test("a response that is only serialized still bypasses", async () => {
		let afterHandlerCalled = false;
		const handler = chain<Base>()
			.afterHandler(() => {
				afterHandlerCalled = true;
			})
			.createHandler(() => new Raw("moved", 302));
		const result = await handler(base);
		expect(result.body).toBe("moved");
		expect(afterHandlerCalled).toBe(false);
	});

	test("a typed response from derive and from afterHandler stays typed", async () => {
		const log: string[] = [];
		const handler = chain<Base>()
			.afterHandler((typed) => {
				log.push(`outer:${JSON.stringify(typed.data)}`);
			})
			.afterHandler((typed) => json({ wrapped: typed.data }, typed.status))
			.derive("user", () => json({ denied: true }, 401))
			.createHandler(() => json("never"));
		const result = await handler(base);
		expect(result.status).toBe(401);
		expect(result.body).toBe('{"wrapped":{"denied":true}}');
		expect(log).toEqual(['outer:{"wrapped":{"denied":true}}']);
	});

	test("typed responses are collected and serialized-only ones are not", () => {
		check(() => {
			const handler = chain<Base>()
				.beforeHandler((ctx) => {
					if (ctx.method === "DELETE") return new Raw("no", 405);
				})
				.derive("user", (ctx) =>
					ctx.method === "GET" ? "alice" : json({ denied: true }, 401),
				)
				.createHandler((ctx) => json({ user: ctx.user }));

			producedBy(handler).toEqualTypeOf<
				Json<{ denied: boolean }, 401> | Json<{ user: string }, 200>
			>();
		});
	});
});
