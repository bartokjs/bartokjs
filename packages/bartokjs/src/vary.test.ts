import { describe, expect, test } from "vitest";
import { json, text } from "./response.ts";
import { vary } from "./vary.ts";

describe("vary", () => {
	test("names the headers that a response depends on", () => {
		const response = vary(text("hi"), "Accept");
		expect(response.headers.get("vary")).toBe("Accept");

		expect(vary(json(1), "Accept", "Accept-Language").headers.get("vary")).toBe(
			"Accept, Accept-Language",
		);
	});

	test("gives the same response back", () => {
		const response = text("hi");
		expect(vary(response, "Accept")).toBe(response);
	});

	test("adds to what is there, and adds no name twice", () => {
		const response = text("hi", { headers: { vary: "Origin" } });
		vary(response, "Accept");
		vary(response, "accept", "ORIGIN", "Accept-Language", "accept-language");

		expect(response.headers.get("vary")).toBe(
			"Origin, Accept, Accept-Language",
		);
	});

	test("so a response that is made once and returned often says it once", () => {
		const once = text("hi");
		for (let i = 0; i < 3; i++) vary(once, "Accept");
		expect(once.headers.get("vary")).toBe("Accept");
	});

	test("adds nothing to a Vary that says everything", () => {
		const response = text("hi", { headers: { vary: "Origin, *" } });
		vary(response, "Accept");
		expect(response.headers.get("vary")).toBe("Origin, *");
	});

	test("a response of the Fetch API", () => {
		const response = new Response("hi", { headers: { vary: "Origin" } });
		expect(vary(response, "Accept")).toBe(response);
		expect(response.headers.get("vary")).toBe("Origin, Accept");
	});

	test("one whose headers cannot be changed is made again, with its body", async () => {
		const redirect = Response.redirect("https://example.com/", 302);
		expect(() => redirect.headers.append("vary", "Accept")).toThrow(TypeError);

		const varied = vary(redirect, "Accept");
		expect(varied).not.toBe(redirect);
		expect(varied.status).toBe(302);
		expect(varied.headers.get("location")).toBe("https://example.com/");
		expect(varied.headers.get("vary")).toBe("Accept");
	});
});
