import { describe, expect, test } from "vitest";
import { renderedUrlOf } from "./payload.ts";

describe("the URL that a page was rendered for", () => {
	test("is what the payload says, at the origin of the page's URL", () => {
		const at = "https://app.test/tr/olmayan?a=1#part";

		expect(renderedUrlOf({ rendered: "/tr/404" }, at)).toBe(
			"https://app.test/tr/404",
		);
		expect(renderedUrlOf({ rendered: "/search?q=a%20b&page=2" }, at)).toBe(
			"https://app.test/search?q=a%20b&page=2",
		);
		expect(renderedUrlOf({ rendered: "/" }, new URL(at))).toBe(
			"https://app.test/",
		);
	});

	test("is the page's URL without its fragment where the payload says none", () => {
		expect(renderedUrlOf({}, "https://app.test/tr/olmayan?a=1#part")).toBe(
			"https://app.test/tr/olmayan?a=1",
		);
		expect(renderedUrlOf({ rendered: undefined }, "https://app.test/")).toBe(
			"https://app.test/",
		);
	});

	test("is a path of the same origin, whatever the path begins with", () => {
		// A request's path can begin with two slashes, which would name a
		// host if it were resolved as a link is.
		expect(
			renderedUrlOf({ rendered: "//evil.test/a?b=1" }, "https://app.test/"),
		).toBe("https://app.test//evil.test/a?b=1");
		expect(renderedUrlOf({ rendered: "/a?b=c?d" }, "https://app.test/x")).toBe(
			"https://app.test/a?b=c?d",
		);
	});
});
