// The longest name of a file on the file systems in use, in bytes of UTF-8.
const MAX_BYTES = 255;
// An extension that is longer than this is not one that is worth keeping
// when a name is cut.
const MAX_EXTENSION_BYTES = 32;

// Characters that are not seen: controls, lone surrogates, the separators of
// lines, the byte order mark, and the marks that turn the direction of text,
// with which `photo<RLO>gpj.exe` is shown as `photoexe.jpg`.
//
// The controls and the surrogates are written out, and not as `\p{Cc}` and
// `\p{Cs}`: the engine of Fastly Compute has no such classes. Its compiler
// writes them out in a service that it builds, but where a module is run as
// it is (in development, by a module runner) the whole of it is refused.
const UNSEEN =
	// eslint-disable-next-line no-control-regex
	/[\u0000-\u001f\u007f-\u009f\ud800-\udfff\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/gu;
// What Windows does not take in a name. The slashes are gone by then.
const RESERVED = /[<>:"|?*]/g;
// The names of devices on Windows, which are those with any extension too.
const DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

/**
 * Makes of the name that a client gave a file one that can be the name of a
 * file on any file system, and in a header: the last part of a path, without
 * characters that are not seen or that a file system refuses, not hidden,
 * not the name of a device, and at most 255 bytes long with its extension
 * kept.
 *
 * ```ts
 * safeFileName("../../etc/passwd"); // "passwd"
 * safeFileName("C:\\Users\\me\\My Report?.pdf"); // "My Report_.pdf"
 * safeFileName(".htaccess"); // "htaccess"
 * safeFileName(""); // "file"
 * ```
 *
 * The storages do not need it: they make keys of their own, and keep the
 * name as it came. It is for a program that uses the name itself.
 *
 * It does not say what the file is: `evil.php` stays `evil.php`. Two names
 * can give the same one, so it is not a key.
 *
 * @param fallback What is given for a name of which nothing is left. It is
 * not made safe.
 */
export function safeFileName(name: string, fallback = "file"): string {
	name = name.normalize("NFC");
	name = name.slice(
		Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1,
	);
	name = name
		.replace(UNSEEN, "")
		.replace(RESERVED, "_")
		.replace(/\s+/gu, " ")
		// Not hidden, and neither `.` nor `..`.
		.replace(/^[. ]+/, "")
		// Windows drops these from the end, so that two names would be one.
		.replace(/[. ]+$/, "");

	if (DEVICE.test(name)) name = "_" + name;

	if (bytesOf(name) > MAX_BYTES) {
		const dot = name.lastIndexOf(".");
		let extension = dot > 0 ? name.slice(dot) : "";
		if (bytesOf(extension) > MAX_EXTENSION_BYTES) extension = "";
		const stem = name.slice(0, name.length - extension.length);
		name =
			cut(stem, MAX_BYTES - bytesOf(extension)).replace(/[. ]+$/, "") +
			extension;
	}

	return name || fallback;
}

const encoder = new TextEncoder();

function bytesOf(text: string): number {
	return encoder.encode(text).length;
}

// The longest start of a text that is no more than so many bytes, and does
// not end inside a character.
function cut(text: string, max: number): string {
	let size = 0;
	let end = 0;
	for (const character of text) {
		const code = character.codePointAt(0)!;
		size += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
		if (size > max) break;
		end += character.length;
	}

	return text.slice(0, end);
}
