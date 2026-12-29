// What a load function returns in place of data, and how it is known.
import { expect, test, vi } from "vitest";
import {
	loaded,
	LoadedOutcome,
	redirect,
	RedirectOutcome,
	refused,
	RefusedOutcome,
} from "./outcome.ts";

test("an outcome is known as what made it", () => {
	expect(loaded({}) instanceof LoadedOutcome).toBe(true);
	expect(redirect("/") instanceof RedirectOutcome).toBe(true);
	expect(refused(404) instanceof RefusedOutcome).toBe(true);

	expect(loaded({}) instanceof RedirectOutcome).toBe(false);
	expect(redirect("/") instanceof RefusedOutcome).toBe(false);
	expect(refused(404) instanceof LoadedOutcome).toBe(false);
});

test("an outcome of another copy of the module is one here too", async () => {
	// As in development, where a page's module can have another copy than
	// the generated routes have.
	vi.resetModules();
	const other = await import("./outcome.ts");
	expect(other.LoadedOutcome).not.toBe(LoadedOutcome);

	expect(other.loaded({}, { status: 404 }) instanceof LoadedOutcome).toBe(true);
	expect(other.redirect("/") instanceof RedirectOutcome).toBe(true);
	expect(other.refused(403) instanceof RefusedOutcome).toBe(true);
});

test("nothing that was parsed is an outcome", () => {
	for (const value of [
		null,
		undefined,
		"redirect",
		{},
		{ to: "https://example.com", status: 302 },
		JSON.parse('{"@bartokjs/pages:outcome":"redirect","to":"/"}'),
	]) {
		expect(value instanceof LoadedOutcome).toBe(false);
		expect(value instanceof RedirectOutcome).toBe(false);
		expect(value instanceof RefusedOutcome).toBe(false);
	}
});
