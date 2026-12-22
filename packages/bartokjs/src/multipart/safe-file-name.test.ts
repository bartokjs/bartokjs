import { describe, expect, test } from "vitest";
import { safeFileName } from "./safe-file-name.ts";

describe("safeFileName", () => {
	test.each([
		["report.pdf", "report.pdf"],
		["My Report (final).PDF", "My Report (final).PDF"],
		["名前.txt", "名前.txt"],
		["émoji 🎉.png", "émoji 🎉.png"],
		// The last part of a path, of either kind.
		["../../etc/passwd", "passwd"],
		["/etc/passwd", "passwd"],
		["C:\\Users\\me\\photo.jpg", "photo.jpg"],
		["a/b\\c/d.txt", "d.txt"],
		["..\\..\\boot.ini", "boot.ini"],
		// Not hidden, and no directory.
		[".htaccess", "htaccess"],
		[".env", "env"],
		["...", "file"],
		["..", "file"],
		[".", "file"],
		[" . .hidden", "hidden"],
		// What Windows refuses, or drops.
		['a<b>c:d"e|f?g*h.txt', "a_b_c_d_e_f_g_h.txt"],
		["trailing. . ", "trailing"],
		["CON", "_CON"],
		["con.txt", "_con.txt"],
		["LPT1.tar.gz", "_LPT1.tar.gz"],
		["COM¹", "_COM¹"],
		["console.log", "console.log"],
		["nul", "_nul"],
		// What is not seen.
		["a\0b\r\nc\td.txt", "abcd.txt"],
		["photo\u202egpj.exe", "photogpj.exe"],
		["\ufeffbom.txt", "bom.txt"],
		["line\u2028break.txt", "linebreak.txt"],
		["lone\ud800surrogate.txt", "lonesurrogate.txt"],
		["a\u007fb\u0085c", "abc"],
		// White space is one space.
		["  many   spaces\u00a0here .txt", "many spaces here .txt"],
		// One form of a character.
		["e\u0301.txt", "\u00e9.txt"],
		// Nothing left.
		["", "file"],
		["   ", "file"],
		["/", "file"],
		["dir/", "file"],
		["\0", "file"],
	])("%j is %j", (name, safe) => {
		expect(safeFileName(name)).toBe(safe);
	});

	test("what is given for nothing can be said", () => {
		expect(safeFileName("", "upload.bin")).toBe("upload.bin");
		expect(safeFileName("..", "")).toBe("");
	});

	test("a long name is cut to 255 bytes, and keeps its extension", () => {
		const long = safeFileName("x".repeat(300) + ".tar.gz");
		expect(long).toBe("x".repeat(252) + ".gz");

		// Bytes, not characters: each of these is three.
		const wide = safeFileName("名".repeat(100) + ".txt");
		expect(wide).toBe("名".repeat(83) + ".txt");
		expect(new TextEncoder().encode(wide).length).toBeLessThanOrEqual(255);

		// Not in the middle of a character of two units.
		const emoji = safeFileName("a" + "🎉".repeat(80) + ".png");
		expect(emoji).toBe("a" + "🎉".repeat(62) + ".png");
		expect(encodeURIComponent(emoji)).toContain("%F0%9F%8E%89.png");
	});

	test("an extension that is too long to be one is cut with the rest", () => {
		const name = safeFileName("a." + "b".repeat(300));
		expect(name).toBe("a." + "b".repeat(253));

		expect(safeFileName("x".repeat(300))).toBe("x".repeat(255));
	});

	test("a name that is cut does not end in what Windows drops", () => {
		expect(safeFileName("x".repeat(250) + " ..... y.txt")).toBe(
			"x".repeat(250) + ".txt",
		);
	});

	test("what it gives, it gives again for itself", () => {
		for (const name of [
			"../../etc/passwd",
			".htaccess",
			"con.txt",
			'a<b>c:d"e|f?g*h.txt',
			"x".repeat(300) + ".tar.gz",
			"  many   spaces\u00a0here .txt",
			"trailing. . ",
			"..CON",
			". nul.txt ",
		]) {
			const once = safeFileName(name);
			expect(safeFileName(once)).toBe(once);
		}
	});
});
