import { describe, expect, test } from "vitest";
import {
	behindProxy,
	createForwarding,
	type ListenerForwardingOptions,
} from "./forwarding.ts";
import type { BartokRequest } from "./request.ts";

// What the proxies say of a request with these headers, which came from
// `peer`.
function said(
	options: ListenerForwardingOptions,
	headers: Record<string, string>,
	peer: string | null = "10.0.0.1",
) {
	const forwarding = createForwarding(options)!;
	const given = new Headers(headers);

	return {
		address: forwarding.addressOf?.(given, peer),
		scheme: forwarding.schemeOf?.(given, peer),
		host: forwarding.hostOf?.(given, peer),
	};
}

describe("the options", () => {
	test("nothing is made of options that ask for nothing", () => {
		expect(createForwarding({})).toBeUndefined();
		expect(createForwarding({ proxy: 0 })).toBeUndefined();
		expect(createForwarding({ proxy: { trust: 0 } })).toBeUndefined();
	});

	test("an origin is a scheme and a host, and nothing else", () => {
		expect(createForwarding({ origin: "https://example.com" })).toMatchObject({
			scheme: "https",
			host: "example.com",
			addressOf: undefined,
			schemeOf: undefined,
			hostOf: undefined,
		});
		expect(
			createForwarding({ origin: "HTTP://localhost:8080/" }),
		).toMatchObject({ scheme: "http", host: "localhost:8080" });

		for (const origin of [
			"example.com",
			"https://",
			"https://example.com/app",
			"https://example.com?x",
			"ftp://example.com",
			"https://user@example.com",
			"",
		]) {
			expect(() => createForwarding({ origin }), origin).toThrow(TypeError);
		}
	});

	test("the proxies that are believed are a number, a list or a function, and never `true`", () => {
		for (const proxy of [true, -1, 1.5, NaN, "1", null, {}, { trust: true }]) {
			expect(
				() => createForwarding({ proxy: proxy as never }),
				JSON.stringify(proxy),
			).toThrow(TypeError);
		}

		for (const entry of [
			"10.0.0.0/33",
			"10.0.0",
			"example.com",
			"::1/129",
			"",
		]) {
			expect(() => createForwarding({ proxy: [entry] }), entry).toThrow(
				/An entry is an IP address or a range/,
			);
		}

		expect(() =>
			createForwarding({ proxy: { trust: 1, host: true as never } }),
		).toThrow(TypeError);
	});
});

describe("the address of the client", () => {
	test("with a number, that many are passed over from the right", () => {
		const headers = {
			"x-forwarded-for": "203.0.113.7, 198.51.100.2, 10.0.0.2",
		};

		expect(said({ proxy: 1 }, headers).address).toBe("10.0.0.2");
		expect(said({ proxy: 2 }, headers).address).toBe("198.51.100.2");
		expect(said({ proxy: 3 }, headers).address).toBe("203.0.113.7");
		// No more than there are: the last one is the farthest that is known.
		expect(said({ proxy: 9 }, headers).address).toBe("203.0.113.7");
	});

	test("what the client wrote is not believed", () => {
		// One proxy, which added the address that it saw to what was there.
		expect(
			said({ proxy: 1 }, { "x-forwarded-for": "1.1.1.1, 203.0.113.7" }).address,
		).toBe("203.0.113.7");
	});

	test("without the header it is what connected", () => {
		expect(said({ proxy: 1 }, {}).address).toBe("10.0.0.1");
		expect(said({ proxy: 1 }, {}, null).address).toBeNull();
	});

	test("with a list, what is in it is passed over, wherever it stands", () => {
		const proxy = ["10.0.0.0/8", "198.51.100.2"];
		const headers = {
			"x-forwarded-for": "203.0.113.7, 198.51.100.2, 10.0.0.2",
		};

		expect(said({ proxy }, headers).address).toBe("203.0.113.7");
		// What connected is not in the list: nothing is believed.
		expect(said({ proxy }, headers, "192.0.2.1").address).toBe("192.0.2.1");
		// Nor is a connection without an address.
		expect(said({ proxy }, headers, null).address).toBeNull();
		// All of them are: the farthest one.
		expect(
			said({ proxy }, { "x-forwarded-for": "10.9.9.9, 10.0.0.2" }).address,
		).toBe("10.9.9.9");
	});

	test("ranges of both kinds, and an address of IPv4 that is written as one of IPv6", () => {
		const proxy = [
			"fd00::/8",
			"::1",
			"172.16.0.0/12",
			"::ffff:192.168.0.0/112",
		];
		const through = (peer: string, entry: string) =>
			said({ proxy }, { "x-forwarded-for": `203.0.113.7, ${entry}` }, peer)
				.address;

		expect(through("fd12:3456::1", "172.31.255.255")).toBe("203.0.113.7");
		expect(through("::1", "::ffff:172.16.0.1")).toBe("203.0.113.7");
		expect(through("::1", "192.168.255.1")).toBe("203.0.113.7");
		expect(through("::1", "172.32.0.1")).toBe("172.32.0.1");
		expect(through("fe80::1%lo0", "172.16.0.1")).toBe("fe80::1%lo0");
		expect(through("0:0:0:0:0:0:0:1", "FD00:0:0:0:0:0:0:9")).toBe(
			"203.0.113.7",
		);
	});

	test("with a function, which is told how far an address is from the server", () => {
		const asked: [string, number][] = [];
		const proxy = (address: string, hop: number) => {
			asked.push([address, hop]);
			return address.startsWith("10.");
		};

		expect(
			said({ proxy }, { "x-forwarded-for": "9.9.9.9, 203.0.113.7, 10.0.0.2" })
				.address,
		).toBe("203.0.113.7");
		expect(asked).toEqual([
			["10.0.0.1", 0],
			["10.0.0.2", 1],
			["203.0.113.7", 2],
		]);
	});

	test("a port and brackets are left out, and what is no address ends the walk", () => {
		const through = (value: string, proxy = 9) =>
			said({ proxy }, { "x-forwarded-for": value }).address;

		expect(through("203.0.113.7:51234")).toBe("203.0.113.7");
		expect(through("[2001:db8::7]:51234")).toBe("2001:db8::7");
		expect(through("[2001:db8::7]")).toBe("2001:db8::7");
		expect(through("::ffff:203.0.113.7")).toBe("203.0.113.7");
		expect(through(" 203.0.113.7 ,10.0.0.2")).toBe("203.0.113.7");

		// The last one that is an address, on the way from the server.
		expect(through("203.0.113.7, unknown, 10.0.0.2")).toBe("10.0.0.2");
		expect(through("203.0.113.7, 300.1.1.1")).toBe("10.0.0.1");
		expect(through("203.0.113.7, [10.0.0.2]")).toBe("10.0.0.1");
		expect(through("203.0.113.7, 10.0.0.2:x")).toBe("10.0.0.1");
		expect(through("203.0.113.7, 1::2::3")).toBe("10.0.0.1");
		expect(through(",")).toBe("10.0.0.1");
	});

	test("a header of the proxy's own with one address", () => {
		const proxy = { trust: 1, address: "CF-Connecting-IP" };

		expect(
			said(
				{ proxy },
				{ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" },
			).address,
		).toBe("203.0.113.7");
	});

	test("`false` leaves the address of what connected", () => {
		const forwarding = createForwarding({
			proxy: { trust: 1, address: false },
		})!;

		expect(forwarding.addressOf).toBeUndefined();
		expect(
			forwarding.schemeOf!(
				new Headers({ "x-forwarded-proto": "https" }),
				"10.0.0.1",
			),
		).toBe("https");
	});
});

describe("a server on a Unix domain socket", () => {
	const headers = {
		"x-forwarded-for": "1.1.1.1, 203.0.113.7",
		"x-forwarded-proto": "https",
	};

	test("what connects has no address, and is believed as the first proxy", () => {
		for (const proxy of [1, ["10.0.0.0/8"], () => false]) {
			expect(said({ proxy, unixSocket: true }, headers, null)).toMatchObject({
				address: "203.0.113.7",
				scheme: "https",
			});
		}
		expect(said({ proxy: 2, unixSocket: true }, headers, null).address).toBe(
			"1.1.1.1",
		);
	});

	test("without it, what has no address is believed by a number alone", () => {
		expect(said({ proxy: 1 }, headers, null).address).toBe("203.0.113.7");
		for (const proxy of [["10.0.0.0/8"], () => true]) {
			expect(said({ proxy }, headers, null)).toMatchObject({
				address: null,
				scheme: undefined,
			});
		}
	});

	test("what connects with an address is asked about as ever", () => {
		expect(
			said({ proxy: ["10.0.0.0/8"], unixSocket: true }, headers, "192.0.2.1")
				.address,
		).toBe("192.0.2.1");
	});

	test("nothing is believed without `proxy`", () => {
		expect(createForwarding({ unixSocket: true })).toBeUndefined();
	});
});

describe("the scheme and the host", () => {
	test("the scheme is believed with the address, and the host is not until it is asked for", () => {
		const headers = {
			"x-forwarded-for": "203.0.113.7",
			"x-forwarded-proto": "https",
			"x-forwarded-host": "example.com",
		};

		expect(said({ proxy: 1 }, headers)).toEqual({
			address: "203.0.113.7",
			scheme: "https",
			host: undefined,
		});
		expect(
			said({ proxy: { trust: 1, host: "x-forwarded-host" } }, headers).host,
		).toBe("example.com");
		expect(
			said({ proxy: { trust: 1, scheme: false } }, headers).scheme,
		).toBeUndefined();
	});

	test("nothing is said by what is not believed, and by a header that is not there", () => {
		const proxy = { trust: ["10.0.0.0/8"], host: "x-forwarded-host" };
		const headers = {
			"x-forwarded-proto": "https",
			"x-forwarded-host": "example.com",
		};

		expect(said({ proxy }, headers, "192.0.2.1")).toEqual({
			address: "192.0.2.1",
			scheme: undefined,
			host: undefined,
		});
		expect(said({ proxy }, {})).toEqual({
			address: "10.0.0.1",
			scheme: undefined,
			host: undefined,
		});
		expect(
			said({ proxy }, { "x-forwarded-proto": "gopher" }).scheme,
		).toBeUndefined();
		expect(said({ proxy }, { "x-forwarded-proto": " HTTPS " }).scheme).toBe(
			"https",
		);
	});

	test("of a header that each proxy adds to, the entry of the proxy nearest to the client", () => {
		const proxy = { trust: 2, host: "x-forwarded-host" };
		const headers = {
			"x-forwarded-for": "1.1.1.1, 203.0.113.7, 10.0.0.2",
			"x-forwarded-proto": "http, https, http",
			"x-forwarded-host": "evil.example, example.com, inner.internal",
		};

		expect(said({ proxy }, headers)).toEqual({
			address: "203.0.113.7",
			scheme: "https",
			host: "example.com",
		});

		// One value is taken as it is, however many proxies there were.
		expect(
			said({ proxy }, { ...headers, "x-forwarded-proto": "https" }).scheme,
		).toBe("https");
	});

	test("an origin is said for every request, and no header is asked", () => {
		const forwarding = createForwarding({
			origin: "https://example.com",
			proxy: { trust: 1, host: "x-forwarded-host" },
		})!;

		expect(forwarding.schemeOf).toBeUndefined();
		expect(forwarding.hostOf).toBeUndefined();
		expect(
			forwarding.addressOf!(
				new Headers({ "x-forwarded-for": "203.0.113.7" }),
				"10.0.0.1",
			),
		).toBe("203.0.113.7");
	});
});

describe("the `Forwarded` header", () => {
	const proxy = {
		trust: 2,
		address: "forwarded",
		scheme: "forwarded",
		host: "Forwarded",
	};

	test("is read as the three others are, by its parameters", () => {
		expect(
			said(
				{ proxy },
				{
					forwarded:
						'for=1.1.1.1;proto=http;host=evil.example, For="[2001:db8::7]:4711";Proto=https;host="example.com";by=10.0.0.2, for=10.0.0.2;proto=http',
				},
			),
		).toEqual({
			address: "2001:db8::7",
			scheme: "https",
			host: "example.com",
		});
	});

	test("a value in quotes may have a comma, a semicolon and a quote in it", () => {
		expect(
			said(
				{ proxy: { ...proxy, trust: 1 } },
				{
					forwarded:
						'for=203.0.113.7;host="a,b;c\\"d";proto=https;secret="x, for=9.9.9.9"',
				},
			),
		).toEqual({ address: "203.0.113.7", scheme: "https", host: 'a,b;c"d' });
	});

	test("what is no address ends the walk, and a parameter that is missing says nothing", () => {
		expect(
			said(
				{ proxy },
				{
					forwarded:
						"for=203.0.113.7, for=_hidden;proto=https, for=10.0.0.2;proto=http,",
				},
			),
		).toEqual({ address: "10.0.0.2", scheme: "https", host: undefined });

		expect(
			said({ proxy }, { forwarded: "by=10.0.0.2, proto=https" }),
		).toMatchObject({ address: "10.0.0.1", scheme: "https" });
	});
});

describe("a class of requests behind a proxy", () => {
	// What an adapter's request has, as far as it is asked here.
	abstract class Connected {
		headers: Headers;
		path = "/a";
		asked: string[] = [];

		constructor(headers: Record<string, string>) {
			this.headers = new Headers(headers);
		}

		get scheme(): "http" | "https" {
			this.asked.push("scheme");
			return "http";
		}

		get rawHost(): string {
			this.asked.push("rawHost");
			return "inner.internal:3000";
		}

		get remoteAddress(): string | null {
			this.asked.push("remoteAddress");
			return "10.0.0.1";
		}

		toURL(): URL | null {
			return new URL(this.scheme + "://" + this.rawHost + this.path);
		}

		toWebRequest(path?: string): Request {
			return new Request(
				path === undefined
					? "http://as.the.runtime/made-it"
					: this.scheme + "://" + this.rawHost + path,
			);
		}
	}

	type Made = abstract new (
		headers: Record<string, string>,
	) => BartokRequest & Connected;

	const make = (
		options: ListenerForwardingOptions,
		headers: Record<string, string>,
	) =>
		new (
			behindProxy(
				Connected as unknown as Made,
				createForwarding(options)!,
			) as unknown as new (headers: Record<string, string>) => Connected
		)(headers);

	test("says what the proxy says, and what the connection says where the proxy says nothing", () => {
		const request = make(
			{ proxy: { trust: 1, host: "x-forwarded-host" } },
			{
				"x-forwarded-for": "203.0.113.7",
				"x-forwarded-proto": "https",
				"x-forwarded-host": "example.com",
			},
		);

		expect(request.scheme).toBe("https");
		expect(request.rawHost).toBe("example.com");
		expect(request.remoteAddress).toBe("203.0.113.7");
		expect(request.toURL()?.href).toBe("https://example.com/a");
		expect(request.toWebRequest().url).toBe("https://example.com/a");
		expect(request.toWebRequest("/b").url).toBe("https://example.com/b");

		const direct = make({ proxy: 1 }, {});
		expect(direct.scheme).toBe("http");
		expect(direct.rawHost).toBe("inner.internal:3000");
		expect(direct.remoteAddress).toBe("10.0.0.1");
	});

	test("with an origin the connection is not asked for the scheme and the host", () => {
		const request = make({ origin: "https://example.com" }, {});

		expect(request.toURL()?.href).toBe("https://example.com/a");
		expect(request.toWebRequest().url).toBe("https://example.com/a");
		expect(request.asked).toEqual([]);

		expect(request.remoteAddress).toBe("10.0.0.1");
	});
});
