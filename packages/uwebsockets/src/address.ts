/**
 * An address as text, of the 4 or the 16 bytes that uWebSockets.js gives
 * for it, in the form that Node and the other runtimes give: an address of
 * IPv6 in its short form (RFC 5952), and one of IPv4 that came to a server
 * of both as one of IPv4. `null` for what is neither, as a Unix socket has.
 *
 * The library's own text has every group of an address of IPv6 written
 * out (`0000:0000:…:0001`), which nothing else writes.
 */
export function formatAddress(bytes: Uint8Array): string | null {
	if (bytes.length === 4) {
		return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
	}

	if (bytes.length !== 16) return null;

	const groups: number[] = [];
	for (let i = 0; i < 16; i += 2) {
		groups.push((bytes[i]! << 8) | bytes[i + 1]!);
	}

	// `::ffff:` and an address of IPv4.
	if (
		groups[0] === 0 &&
		groups[1] === 0 &&
		groups[2] === 0 &&
		groups[3] === 0 &&
		groups[4] === 0 &&
		groups[5] === 0xffff
	) {
		return `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
	}

	// The longest run of groups that are zero, the first of them when two
	// are as long, and no run of one.
	let start = -1;
	let length = 0;
	for (let i = 0; i < 8; i++) {
		if (groups[i] !== 0) continue;
		let end = i;
		while (end < 8 && groups[end] === 0) end++;
		if (end - i > length) {
			start = i;
			length = end - i;
		}
		i = end;
	}

	const hex = (from: number, to: number) =>
		groups
			.slice(from, to)
			.map((group) => group.toString(16))
			.join(":");

	return length < 2 ? hex(0, 8) : `${hex(0, start)}::${hex(start + length, 8)}`;
}
