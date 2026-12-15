// `serve()` is tested on each runtime that is on the PATH: see `suite.ts`.
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { forwardingOf, portOf } from "./abstract-server.ts";
import { describeServe, type ServeSuite } from "./suite.ts";

const here = import.meta.dirname;

const runtimes: ServeSuite[] = [
	{ runtime: "node", command: "node", args: [join(here, "fixture-node.ts")] },
	{ runtime: "bun", command: "bun", args: [join(here, "fixture-bun.ts")] },
	{
		runtime: "deno",
		command: "deno",
		args: ["run", "-A", join(here, "fixture-deno.ts")],
	},
];

for (const runtime of runtimes) describeServe(runtime);

describe("the origin and the proxies of the environment", () => {
	const before = {
		ORIGIN: process.env.ORIGIN,
		TRUST_PROXY: process.env.TRUST_PROXY,
	};
	afterEach(() => {
		for (const name of ["ORIGIN", "TRUST_PROXY"] as const) {
			if (before[name] === undefined) delete process.env[name];
			else process.env[name] = before[name];
		}
	});

	test("are those that were asked for, whatever the environment says", () => {
		process.env.ORIGIN = "https://env.example";
		process.env.TRUST_PROXY = "3";

		expect(forwardingOf({ origin: "http://localhost", proxy: 0 })).toEqual({
			origin: "http://localhost",
			proxy: 0,
		});
	});

	test("are ORIGIN and TRUST_PROXY without them", () => {
		delete process.env.ORIGIN;
		delete process.env.TRUST_PROXY;
		expect(forwardingOf({})).toEqual({ origin: undefined, proxy: undefined });

		process.env.ORIGIN = " https://env.example ";
		process.env.TRUST_PROXY = " 2 ";
		expect(forwardingOf({})).toEqual({
			origin: "https://env.example",
			proxy: 2,
		});

		process.env.ORIGIN = "";
		process.env.TRUST_PROXY = "10.0.0.0/8, 127.0.0.1 ,::1";
		expect(forwardingOf({})).toEqual({
			origin: undefined,
			proxy: ["10.0.0.0/8", "127.0.0.1", "::1"],
		});
	});

	test.each(["true", "yes", "1.5", "-1", "10.0.0.0/40", "loopback", "1,"])(
		"TRUST_PROXY of %j is an error",
		(value) => {
			delete process.env.ORIGIN;
			process.env.TRUST_PROXY = value;
			expect(() => forwardingOf({})).toThrow(TypeError);
			expect(() => forwardingOf({})).toThrow("TRUST_PROXY of the environment");
			// The option is what counts where there is one.
			expect(forwardingOf({ proxy: 1 }).proxy).toBe(1);
		},
	);

	test("an ORIGIN that is none is an error", () => {
		delete process.env.TRUST_PROXY;
		process.env.ORIGIN = "example.com";
		expect(() => forwardingOf({})).toThrow("ORIGIN of the environment");
		expect(forwardingOf({ origin: "https://example.com" }).origin).toBe(
			"https://example.com",
		);
	});

	test("an option that is wrong is an error that does not name the environment", () => {
		delete process.env.ORIGIN;
		delete process.env.TRUST_PROXY;
		expect(() => forwardingOf({ proxy: true as never })).toThrow(
			/^The proxies that are believed/,
		);
	});
});

describe("the port", () => {
	const before = process.env.PORT;
	afterEach(() => {
		if (before === undefined) delete process.env.PORT;
		else process.env.PORT = before;
	});

	test("is the one that was asked for, also 0", () => {
		process.env.PORT = "4000";
		expect(portOf(8080)).toBe(8080);
		expect(portOf(0)).toBe(0);
	});

	test("is PORT of the environment without one", () => {
		process.env.PORT = "4000";
		expect(portOf(undefined)).toBe(4000);
	});

	test.each(["", "  "])("is 3000 with a PORT of %j", (value) => {
		process.env.PORT = value;
		expect(portOf(undefined)).toBe(3000);
	});

	test.each([
		["0", 0],
		["65535", 65535],
		[" 8080 ", 8080],
		["0080", 80],
	])("is %j of the environment as a number", (value, port) => {
		process.env.PORT = value;
		expect(portOf(undefined)).toBe(port);
	});

	test.each([
		"http",
		"abc",
		"99999",
		"65536",
		"-1",
		"80.5",
		"0x50",
		"1e3",
		"80 80",
		"Infinity",
	])("is an error with a PORT of %j, which is no port", (value) => {
		process.env.PORT = value;
		expect(() => portOf(undefined)).toThrow(RangeError);
		expect(() => portOf(undefined)).toThrow(
			`PORT of the environment is "${value}"`,
		);
		// The option is what counts where there is one.
		expect(portOf(8080)).toBe(8080);
	});

	test("is 3000 without PORT", () => {
		delete process.env.PORT;
		expect(portOf(undefined)).toBe(3000);
	});
});
