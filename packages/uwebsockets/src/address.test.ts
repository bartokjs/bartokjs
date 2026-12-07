import { isIP } from "node:net";
import { describe, expect, test } from "vitest";
import { formatAddress } from "./address.ts";

const bytes = (...groups: number[]) =>
	Uint8Array.from(groups.flatMap((group) => [group >> 8, group & 0xff]));

describe("formatAddress()", () => {
	test("four bytes are an address of IPv4", () => {
		expect(formatAddress(Uint8Array.of(203, 0, 113, 7))).toBe("203.0.113.7");
	});

	test("an address of IPv4 that came to a server of both is one of IPv4", () => {
		expect(formatAddress(bytes(0, 0, 0, 0, 0, 0xffff, 0xcb00, 0x7107))).toBe(
			"203.0.113.7",
		);
	});

	test.each([
		[[0, 0, 0, 0, 0, 0, 0, 1], "::1"],
		[[0, 0, 0, 0, 0, 0, 0, 0], "::"],
		[[0x2001, 0xdb8, 0, 0, 0, 0, 0, 1], "2001:db8::1"],
		[[0x2001, 0xdb8, 0, 1, 0, 0, 0, 1], "2001:db8:0:1::1"],
		// The first of two runs that are as long.
		[[0x2001, 0, 0, 1, 0, 0, 2, 3], "2001::1:0:0:2:3"],
		// One group that is zero is written out.
		[[0x2001, 0xdb8, 0, 1, 2, 3, 4, 5], "2001:db8:0:1:2:3:4:5"],
		[[0xfe80, 0, 0, 0, 0, 0, 0, 0], "fe80::"],
		[[1, 2, 3, 4, 5, 6, 7, 8], "1:2:3:4:5:6:7:8"],
		[[0, 0, 0, 0, 0, 0xfffe, 1, 2], "::fffe:1:2"],
	])("the short form of %j is %s", (groups, expected) => {
		const address = formatAddress(bytes(...groups));

		expect(address).toBe(expected);
		expect(isIP(address!)).toBe(6);
	});

	test("anything else is no address", () => {
		expect(formatAddress(new Uint8Array(0))).toBeNull();
		expect(formatAddress(new Uint8Array(5))).toBeNull();
	});
});
