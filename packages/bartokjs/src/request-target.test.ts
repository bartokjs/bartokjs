import { describe, expect, test } from "vitest";
import {
	isValidHost,
	parseRequestTarget,
	stripAbsoluteForm,
} from "./request-target.ts";

function path(target: string): string | undefined {
	return parseRequestTarget(target)?.path;
}

describe("splitting", () => {
	test.each([
		["/", "/", ""],
		["/hello", "/hello", ""],
		["/hello/", "/hello/", ""],
		["/a/b?x=1&y=2", "/a/b", "?x=1&y=2"],
		["/?", "/", "?"],
		["/a??x=1", "/a", "??x=1"],
		["/a?x=/../y", "/a", "?x=/../y"],
		["/a?x=%zz&y=caf%c3%a9", "/a", "?x=%zz&y=caf%c3%a9"],
	])("%s", (target, expectedPath, expectedQuery) => {
		expect(parseRequestTarget(target)).toEqual({
			path: expectedPath,
			queryString: expectedQuery,
		});
	});

	test("a clean path is returned as the same string", () => {
		const target = "/api/users/12345";
		expect(path(target)).toBe(target);
	});
});

describe("clean paths are left alone", () => {
	test.each([
		"/.well-known/acme-challenge/x",
		"/a/.hidden",
		"/a/..b",
		"/a/b..",
		"/a/...",
		"/a.b/c..d",
		"//foo",
		"/foo//bar",
		"/a/b//",
		"/~user/file-name_1.tar.gz",
		"/a:b@c/!$&'()*+,;=",
	])("%s", (target) => {
		expect(path(target)).toBe(target);
	});
});

describe("dot segments", () => {
	test.each([
		["/a/./b", "/a/b"],
		["/a/../b", "/b"],
		["/a/b/../../c", "/c"],
		["/a/..", "/"],
		["/a/b/..", "/a/"],
		["/a/.", "/a/"],
		["/.", "/"],
		["/..", "/"],
		["/../../x", "/x"],
		["/a/../../../b", "/b"],
		["/a//../b", "/a/b"],
		["/a/./", "/a/"],
		["/a/../?x=1", "/"],
		["/a/..?x=1", "/"],
	])("%s becomes %s", (target, expected) => {
		expect(path(target)).toBe(expected);
	});

	test("a first empty segment is a segment, not a host", () => {
		// `new URL("//x/../admin", base)` would give "/admin".
		expect(path("//x/../admin")).toBe("//admin");
		expect(path("//evil.example/a/../b")).toBe("//evil.example/b");
	});
});

describe("percent-encoded dots", () => {
	test.each([
		["/a/%2e/b", "/a/b"],
		["/a/%2E/b", "/a/b"],
		["/a/%2e%2e/b", "/b"],
		["/a/.%2E/b", "/b"],
		["/a/%2e./b", "/b"],
		["/a/%2E%2e", "/"],
		["/%2e%2e/%2e%2e/etc", "/etc"],
	])("%s becomes %s", (target, expected) => {
		expect(path(target)).toBe(expected);
	});

	test("an encoded dot inside a segment is decoded but is no dot segment", () => {
		expect(path("/a%2eb")).toBe("/a.b");
		expect(path("/a/%2e%2e%2e/b")).toBe("/a/.../b");
		expect(path("/a/%2ehidden")).toBe("/a/.hidden");
	});

	test("decoding happens once", () => {
		// `%25` is an encoded percent sign, and the `2e` after it is plain text.
		expect(path("/%252e%252e/x")).toBe("/%252e%252e/x");
		expect(path("/a/%25%32%65%25%32%65/b")).toBe("/a/%252e%252e/b");
	});

	test("an encoded slash never makes a dot segment or a boundary", () => {
		expect(path("/..%2f..%2fetc")).toBe("/..%2F..%2Fetc");
		expect(path("/a/..%2Fb")).toBe("/a/..%2Fb");
		expect(path("/a%2Fb/../c")).toBe("/c");
		expect(path("/a/..%5Cb")).toBe("/a/..%5Cb");
	});
});

describe("percent-encoding has one spelling", () => {
	test("hex digits are upper-cased", () => {
		expect(path("/caf%c3%a9")).toBe("/caf%C3%A9");
		expect(path("/caf%C3%a9")).toBe("/caf%C3%A9");
		expect(path("/a%2fb")).toBe("/a%2Fb");
	});

	test("a path that is already canonical is returned as the same string", () => {
		const target = "/caf%C3%A9/men%C3%BC";
		expect(path(target)).toBe(target);
	});

	test("letters, digits and - . _ ~ are decoded", () => {
		expect(path("/%61dmin")).toBe("/admin");
		expect(path("/%41%5A%61%7a%30%39")).toBe("/AZaz09");
		expect(path("/a%2Db%5Fc%7Ed")).toBe("/a-b_c~d");
	});

	test("reserved characters stay as they were sent", () => {
		const target = "/%2F%3F%23%25%3A%40%21%24%26%27%28%29%2A%2B%2C%3B%3D";
		expect(path(target)).toBe(target);
		expect(path("/a,b;c=d")).toBe("/a,b;c=d");
	});

	test("encoded control characters and spaces stay encoded", () => {
		expect(path("/a%20b%00c%0d%0a")).toBe("/a%20b%00c%0D%0A");
	});

	test("a percent sign that starts no encoding is encoded", () => {
		expect(path("/100%")).toBe("/100%25");
		expect(path("/a%zz")).toBe("/a%25zz");
		expect(path("/a%2")).toBe("/a%252");
		expect(path("/a%%41")).toBe("/a%25A");
	});

	test("characters that are not allowed in a path are encoded", () => {
		expect(path('/a"b<c>d')).toBe("/a%22b%3Cc%3Ed");
		expect(path("/a[b]c^d`e")).toBe("/a%5Bb%5Dc%5Ed%60e");
		expect(path("/a{b|c}")).toBe("/a%7Bb%7Cc%7D");
	});

	test("non-ASCII characters are encoded as UTF-8", () => {
		expect(path("/café")).toBe("/caf%C3%A9");
		expect(path("/日本/x")).toBe("/%E6%97%A5%E6%9C%AC/x");
		expect(path("/🎉")).toBe("/%F0%9F%8E%89");
		expect(path("/café?q=日本")).toBe("/caf%C3%A9");
	});

	test("a raw and an encoded spelling give the same path", () => {
		expect(path("/café/menü")).toBe(path("/caf%c3%a9/men%C3%bc"));
		expect(path("/a|b")).toBe(path("/a%7cb"));
	});
});

describe("rejected targets", () => {
	test.each([
		["an empty target", ""],
		["asterisk form", "*"],
		["no leading slash", "a/b"],
		["absolute form", "http://example.com/a"],
		["a foreign scheme", "file:///etc/passwd"],
		["authority form", "example.com:443"],
		["a fragment", "/a#frag"],
		["a fragment after the query", "/a?x=1#frag"],
		["a fragment before the query", "/a#frag?x=1"],
		["a backslash", "/a\\b"],
		["a backslash dot segment", "/a\\..\\b"],
		["a space", "/a b"],
		["a space in the query", "/a?x=1 2"],
		["a tab", "/a\tb"],
		["a line feed", "/a\nb"],
		["a carriage return in the query", "/a?x=\r"],
		["a NUL", "/a\0b"],
		["a DEL", "/a\x7fb"],
		["an unpaired surrogate", "/a\ud800b"],
	])("%s", (_name, target) => {
		expect(parseRequestTarget(target)).toBeUndefined();
	});
});

describe("properties", () => {
	const targets = [
		"/",
		"/a/b/c",
		"/a/./b/../c",
		"/%2e%2e/a",
		"/caf%c3%a9",
		"/café",
		"/100%",
		"/a%zz/%41",
		"/a%25%32%65",
		"/a{b}|c[d]",
		"//x/../admin",
		"/a/..%2f../b",
		"/%252e%252e/x",
	];

	test.each(targets)("normalizing %s twice changes nothing", (target) => {
		const once = path(target)!;
		expect(path(once)).toBe(once);
	});

	test.each(targets)(
		"%s: a URL keeps the canonical path as it is",
		(target) => {
			const canonical = path(target)!;
			expect(new URL("http://x" + canonical).pathname).toBe(canonical);
		},
	);

	// Where the URL Standard and the canonical form agree, the result must be
	// the same as `new URL` gives when the target is joined to an origin.
	test.each([
		"/a/./b/../c",
		"/a/b/..",
		"/a/%2e%2e/b",
		"/a//../b",
		"//x/../admin",
		"/café/x",
		'/a"b<c>',
		"/a{b}",
	])("%s matches the URL Standard", (target) => {
		expect(path(target)).toBe(new URL("http://x" + target).pathname);
	});
});

describe("stripAbsoluteForm", () => {
	test.each([
		["http://example.com/a/b?x=1", "example.com", "/a/b?x=1"],
		["https://example.com/a", "example.com", "/a"],
		["HTTP://Example.COM/a", "example.com", "/a"],
		["http://example.com:8080/a", "example.com:8080", "/a"],
		["http://example.com", "example.com", "/"],
		["http://example.com?x=1", "example.com", "/?x=1"],
		["http://[::1]:3000/a", "[::1]:3000", "/a"],
		["http://example.com//other.example/a", "example.com", "//other.example/a"],
	])("%s with Host %s gives %s", (target, host, expected) => {
		expect(stripAbsoluteForm(target, host)).toBe(expected);
	});

	test.each([
		["another host", "http://other.example/a", "example.com"],
		["a missing port", "http://example.com/a", "example.com:8080"],
		["userinfo", "http://user:pass@example.com/a", "example.com"],
		["no Host header", "http://example.com/a", ""],
		["an empty authority", "http:///a", ""],
		["a foreign scheme", "ftp://example.com/a", "example.com"],
		["a file URL", "file:///etc/passwd", ""],
		["a custom scheme", "myapp://example.com/a", "example.com"],
		["asterisk form", "*", "example.com"],
		["authority form", "example.com:443", "example.com:443"],
		["a relative path", "a/b", "example.com"],
	])("rejects %s", (_name, target, host) => {
		expect(stripAbsoluteForm(target, host)).toBeUndefined();
	});

	test("a fragment survives the strip and is rejected by the parser", () => {
		const stripped = stripAbsoluteForm(
			"http://example.com#frag",
			"example.com",
		);
		expect(stripped).toBe("/#frag");
		expect(parseRequestTarget(stripped!)).toBeUndefined();
	});
});

describe("isValidHost", () => {
	test.each([
		"example.com",
		"example.com:8080",
		"EXAMPLE.com",
		"example.com.",
		"localhost",
		"my_internal-host",
		"xn--bcher-kva.example",
		"127.0.0.1:3000",
		"[::1]",
		"[::1]:3000",
		"[2001:DB8::1]",
		"[::ffff:127.0.0.1]",
		"example.com:",
	])("accepts %s", (host) => {
		expect(isValidHost(host)).toBe(true);
	});

	test.each([
		["an empty host", ""],
		["userinfo", "user:pass@example.com"],
		["a path", "example.com/evil"],
		["a query", "example.com?foo=bar"],
		["a fragment", "example.com#frag"],
		["a scheme", "https://example.com"],
		["a non-numeric port", "example.com:abc"],
		["a port that is too long", "example.com:123456"],
		["several hosts", "example.com, other.example"],
		["a space", "example .com"],
		["a backslash", "example.com\\evil"],
		["a raw non-ASCII name", "über.example"],
		["an unclosed bracket", "[::1"],
		["a percent sign", "exa%6dple.com"],
	])("rejects %s", (_name, host) => {
		expect(isValidHost(host)).toBe(false);
	});
});
