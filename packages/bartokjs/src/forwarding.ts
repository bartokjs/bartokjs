import {
	clientAddress,
	type BartokRequest,
	type RequestHeaders,
} from "./request.ts";
import { isValidHost } from "./request-target.ts";

/**
 * Trusted proxies:
 *
 * - a number: that many proxies, counted from the server. `1` is a single
 *   nginx, or a hosting platform's router, in front of the server.
 * - a list of addresses and ranges (`"10.0.0.0/8"`, `"127.0.0.1"`,
 *   `"fd00::/8"`): the peer that connected, if it is in the list, and then
 *   the header's entries from the end, as long as each one is in the list.
 * - a function, for any other case. It receives an address, and its number
 *   of hops from the server: `0` is the peer that connected.
 *
 * There is no `true`. A proxy appends to the header that the client sent, so
 * the start of the header is what the client wrote.
 */
export type ProxyTrust =
	| number
	| readonly string[]
	| ((address: string, hop: number) => boolean);

/**
 * Options for the proxies in front of the server: which ones are trusted,
 * and which headers are read.
 */
export interface ProxyOptions {
	/** Trusted proxies. */
	trust: ProxyTrust;
	/**
	 * The header that has the client's address. The default is
	 * `"x-forwarded-for"`. `"forwarded"` is the header of RFC 7239. A proxy's
	 * own header with a single address (`"x-real-ip"`, `"cf-connecting-ip"`)
	 * is named the same way. With `false`, no header is trusted, and
	 * `remoteAddress` stays the address of the peer that connected.
	 */
	address?: string | false;
	/**
	 * The header that has the scheme that the client used. The default is
	 * `"x-forwarded-proto"`. `"forwarded"` is the header of RFC 7239. With
	 * `false`, no header is trusted.
	 */
	scheme?: string | false;
	/**
	 * The header that has the host that the client requested, such as
	 * `"x-forwarded-host"` or `"forwarded"`. **The default is `false`.** A
	 * proxy that adds the client's address does not necessarily remove a
	 * host that the client wrote into this header itself. Name the header
	 * only when the proxy is known to set it.
	 */
	host?: string | false;
}

/**
 * Options of an adapter for a server behind a proxy, or with a single
 * public address. With either option, a request's `scheme`, `rawHost`, and
 * `remoteAddress` have the public values, and so do `toURL()` and
 * `toWebRequest()`.
 */
export interface ForwardingOptions {
	/**
	 * The server's public scheme and host, such as `"https://example.com"`,
	 * for a server with a single public address. Every request has them as
	 * its `scheme` and `rawHost`, and no header is trusted for either.
	 */
	origin?: string;
	/**
	 * Trusted proxies in front of the server. See {@link ProxyOptions}.
	 * `proxy: 1` and the like are short for `proxy: { trust: 1 }`.
	 */
	proxy?: ProxyTrust | ProxyOptions;
}

/**
 * {@link ForwardingOptions} for an adapter whose server can listen on a
 * Unix domain socket.
 */
export interface ListenerForwardingOptions extends ForwardingOptions {
	/**
	 * Whether the server listens on a Unix domain socket. A peer that
	 * connects to the socket has no address, and is trusted as the first
	 * proxy, whatever `proxy` lists, because it is a process on the same
	 * machine with write permission on the socket file. `serve()` sets this
	 * option for a server with `unix`. Without `proxy`, no proxy is trusted.
	 */
	unixSocket?: boolean;
}

/**
 * {@link ForwardingOptions}, validated and prepared for an adapter. See
 * {@link behindProxy}.
 */
export interface Forwarding {
	/** The scheme of the `origin`, when there is one. */
	readonly scheme: "http" | "https" | undefined;
	/** The host of the `origin`, when there is one. */
	readonly host: string | undefined;
	/**
	 * Returns the client's address that the trusted proxies report, from a
	 * request's headers and the peer's address. `undefined` when `address`
	 * is `false`.
	 */
	readonly addressOf:
		| ((headers: RequestHeaders, peer: string | null) => string | null)
		| undefined;
	/**
	 * Returns the scheme that the client used, or `undefined` when no
	 * trusted proxy reports it.
	 */
	readonly schemeOf:
		| ((
				headers: RequestHeaders,
				peer: string | null,
		  ) => "http" | "https" | undefined)
		| undefined;
	/**
	 * Returns the host that the client requested, or `undefined` when no
	 * trusted proxy reports it.
	 */
	readonly hostOf:
		| ((headers: RequestHeaders, peer: string | null) => string | undefined)
		| undefined;
}

/**
 * Validates and prepares the options. Returns `undefined` when the options
 * configure nothing, so that an adapter can leave its requests unchanged.
 *
 * @throws {TypeError} for an invalid `origin`, a `trust` that is not a
 * non-negative integer, a list, or a function, a list entry that is not an
 * IP address or a range, and a header option that is not a header name or
 * `false`.
 */
export function createForwarding(
	options: ListenerForwardingOptions,
): Forwarding | undefined {
	let scheme: "http" | "https" | undefined;
	let host: string | undefined;

	if (options.origin !== undefined) {
		const match = /^(https?):\/\/([^/?#]+)\/?$/i.exec(options.origin);
		if (!match || !isValidHost(match[2]!)) {
			throw new TypeError(
				`Invalid origin ${JSON.stringify(options.origin)}: an origin is a scheme and a host, such as "https://example.com"`,
			);
		}

		scheme = match[1]!.toLowerCase() as "http" | "https";
		host = match[2]!;
	}

	const proxy = proxyOf(options.proxy, options.unixSocket);
	if (!proxy) {
		return scheme === undefined
			? undefined
			: {
					scheme,
					host,
					addressOf: undefined,
					schemeOf: undefined,
					hostOf: undefined,
				};
	}

	const { trusts, address, needsBytes } = proxy;

	// The address that the walk found, for who asked for it: the walk itself
	// returns how far it went.
	let found: string | null = null;

	// Goes from what connected towards the client, for as long as it is
	// believed, and returns how many proxies were. The address is the first
	// one that is not believed, or the last one that there is.
	const walk = (headers: RequestHeaders, peer: string | null): number => {
		found = peer;
		if (
			!trusts(peer, 0, needsBytes && peer !== null ? bytesOf(peer) : undefined)
		) {
			return 0;
		}

		let depth = 1;
		const value = address === undefined ? null : headers.get(address);
		if (!value) return depth;

		const entries =
			address === "forwarded"
				? forwardedElements(value).map((element) => element.for ?? "")
				: value.split(",");

		for (let i = entries.length - 1; i >= 0; i--) {
			// What is no address ends the walk: nothing beyond it can be placed.
			const entry = parseEntry(entries[i]!);
			if (!entry) break;

			found = entry.address;
			if (!trusts(entry.address, depth, entry.bytes)) break;
			depth++;
		}

		return depth;
	};

	// What the proxy nearest to the client says, of a header that each proxy
	// adds to: the proxies that were passed are counted from the right. A
	// header with one value is that proxy's whoever set it.
	const said = (
		header: string,
		parameter: "proto" | "host",
		headers: RequestHeaders,
		peer: string | null,
	): string | undefined => {
		const value = headers.get(header);
		if (!value) return undefined;

		const depth = walk(headers, peer);
		if (depth === 0) return undefined;

		if (header === "forwarded") {
			const elements = forwardedElements(value);
			return elements[Math.max(0, elements.length - depth)]?.[parameter];
		}

		const entries = value.split(",");
		return entries[Math.max(0, entries.length - depth)]!.trim();
	};

	const schemeHeader = proxy.scheme;
	const hostHeader = proxy.host;

	return {
		scheme,
		host,
		addressOf:
			address === undefined
				? undefined
				: (headers, peer) => {
						walk(headers, peer);
						return found;
					},
		schemeOf:
			scheme !== undefined || schemeHeader === undefined
				? undefined
				: (headers, peer) => {
						const value = said(
							schemeHeader,
							"proto",
							headers,
							peer,
						)?.toLowerCase();
						return value === "http" || value === "https" ? value : undefined;
					},
		hostOf:
			host !== undefined || hostHeader === undefined
				? undefined
				: (headers, peer) =>
						said(hostHeader, "host", headers, peer) || undefined,
	};
}

// Whether an address is believed: the address as it is given to the
// program, how far it is from the server, and its bytes when a list is
// what is asked.
type Trusts = (
	address: string | null,
	hop: number,
	bytes: number[] | undefined,
) => boolean;

interface Proxy {
	trusts: Trusts;
	needsBytes: boolean;
	address: string | undefined;
	scheme: string | undefined;
	host: string | undefined;
}

function proxyOf(
	given: ForwardingOptions["proxy"],
	unixSocket: boolean | undefined,
): Proxy | undefined {
	if (given === undefined) return undefined;

	const options: ProxyOptions =
		typeof given === "object" && given !== null && !Array.isArray(given)
			? (given as ProxyOptions)
			: { trust: given as ProxyTrust };

	const trust = options.trust;
	let trusts: Trusts;
	let needsBytes = false;

	if (typeof trust === "number") {
		if (!Number.isInteger(trust) || trust < 0) {
			throw new TypeError(
				`Invalid number of trusted proxies, ${trust}: \`trust\` must be a whole number, 0 for none`,
			);
		}

		if (trust === 0) return undefined;
		trusts = (_address, hop) => hop < trust;
	} else if (Array.isArray(trust)) {
		const ranges = (trust as readonly string[]).map(rangeOf);
		needsBytes = true;
		trusts = (_address, _hop, bytes) =>
			bytes !== undefined && ranges.some((range) => isWithin(bytes, range));
	} else if (typeof trust === "function") {
		trusts = (address, hop) => address !== null && trust(address, hop);
	} else {
		throw new TypeError(
			"`trust` must be the number of trusted proxies, a list of their addresses and ranges, or a function. `true` is not accepted: give the number of proxies",
		);
	}

	// What connected over a Unix domain socket is the first proxy, and has
	// no address to look up in a list or to ask a function about.
	if (unixSocket) {
		const listed = trusts;
		trusts = (address, hop, bytes) =>
			(hop === 0 && address === null) || listed(address, hop, bytes);
	}

	return {
		trusts,
		needsBytes,
		address: headerOf(options.address, "x-forwarded-for"),
		scheme: headerOf(options.scheme, "x-forwarded-proto"),
		host: headerOf(options.host, false),
	};
}

function headerOf(
	given: string | false | undefined,
	otherwise: string | false,
): string | undefined {
	const name = given ?? otherwise;
	if (name === false) return undefined;

	if (typeof name !== "string" || name === "") {
		throw new TypeError(
			"A forwarding header's option must be the header's name, or `false` to ignore the header",
		);
	}

	return name.toLowerCase();
}

interface Range {
	bytes: number[];
	bits: number;
}

function rangeOf(given: string): Range {
	// What a program without types gives may be anything.
	const text = String(given);
	const slash = text.indexOf("/");
	const address = slash === -1 ? text : text.slice(0, slash);
	const bytes = bytesOf(address.trim());

	let bits = bytes ? bytes.length * 8 : 0;
	if (bytes && slash !== -1) {
		const given = text.slice(slash + 1);
		bits = /^\d{1,3}$/.test(given) ? Number(given) : -1;
		// A range of IPv4 that is written as one of IPv6.
		if (address.includes(":") && bytes.length === 4) bits -= 96;
	}

	if (!bytes || bits < 0 || bits > bytes.length * 8) {
		throw new TypeError(
			`Invalid entry in the list of trusted proxies: ${JSON.stringify(text)}. An entry is an IP address or a range of them, such as "10.0.0.0/8"`,
		);
	}

	return { bytes, bits };
}

function isWithin(bytes: number[], range: Range): boolean {
	if (bytes.length !== range.bytes.length) return false;

	for (let i = 0, bits = range.bits; bits > 0; i++, bits -= 8) {
		const mask = bits >= 8 ? 0xff : (0xff << (8 - bits)) & 0xff;
		if ((bytes[i]! & mask) !== (range.bytes[i]! & mask)) return false;
	}

	return true;
}

// One entry of a list of addresses: the address without the port and the
// brackets that some proxies write, as a request gives one, and its bytes.
// Nothing for what is no address: `unknown`, a name that stands for one.
function parseEntry(
	entry: string,
): { address: string; bytes: number[] } | undefined {
	let text = entry.trim();

	if (text.charCodeAt(0) === 91 /* [ */) {
		const end = text.indexOf("]");
		if (end === -1 || !/^(?::\d{1,5})?$/.test(text.slice(end + 1))) {
			return undefined;
		}

		text = text.slice(1, end);
		if (!text.includes(":")) return undefined;
	} else {
		// One colon is before a port; an address of IPv6 has two at least.
		const colon = text.indexOf(":");
		if (colon !== -1 && !text.includes(":", colon + 1)) {
			if (!/^\d{1,5}$/.test(text.slice(colon + 1))) return undefined;
			text = text.slice(0, colon);
		}
	}

	const bytes = bytesOf(text);
	return bytes && { address: clientAddress(text), bytes };
}

// The bytes of an address: 4 of IPv4, 16 of IPv6. An address of IPv4 that
// is written as one of IPv6 (`::ffff:203.0.113.7`) has the 4, so that it is
// found in a list that is written the short way.
function bytesOf(address: string): number[] | undefined {
	if (!address.includes(":")) return bytesOfIpv4(address);

	// The name of an interface is no part of the address.
	const zone = address.indexOf("%");
	const text = zone === -1 ? address : address.slice(0, zone);

	const halves = text.split("::");
	if (halves.length > 2) return undefined;

	const short = halves.length === 2;
	const head = groupsOf(halves[0]!, !short);
	const tail = short ? groupsOf(halves[1]!, true) : [];
	if (!head || !tail) return undefined;

	const missing = 16 - head.length - tail.length;
	if (short ? missing < 2 : missing !== 0) return undefined;

	const bytes = [...head, ...new Array<number>(missing).fill(0), ...tail];

	for (let i = 0; i < 10; i++) {
		if (bytes[i] !== 0) return bytes;
	}

	return bytes[10] === 0xff && bytes[11] === 0xff ? bytes.slice(12) : bytes;
}

function bytesOfIpv4(text: string): number[] | undefined {
	const parts = text.split(".");
	if (parts.length !== 4) return undefined;

	const bytes: number[] = [];
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return undefined;
		bytes.push(Number(part));
	}

	return bytes;
}

// The bytes of the groups of an address of IPv6 on one side of its `::`.
// The last group of the address may be an address of IPv4.
function groupsOf(text: string, last: boolean): number[] | undefined {
	if (text === "") return [];

	const parts = text.split(":");
	const bytes: number[] = [];

	for (let i = 0; i < parts.length; i++) {
		const part = parts[i]!;

		if (last && i === parts.length - 1 && part.includes(".")) {
			const ipv4 = bytesOfIpv4(part);
			if (!ipv4) return undefined;
			bytes.push(...ipv4);
		} else {
			if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return undefined;
			const group = parseInt(part, 16);
			bytes.push(group >> 8, group & 0xff);
		}
	}

	return bytes;
}

interface ForwardedElement {
	for?: string;
	proto?: string;
	host?: string;
}

// The elements of a `Forwarded` header (RFC 7239), one for each proxy, with
// the three parameters that are asked about. A value may be in quotes, with
// commas and semicolons in it.
function forwardedElements(value: string): ForwardedElement[] {
	const elements: ForwardedElement[] = [];
	let element: ForwardedElement = {};
	let any = false;
	let i = 0;

	for (;;) {
		let start = i;
		while (i < value.length && !"=;,".includes(value[i]!)) i++;
		const name = value.slice(start, i).trim().toLowerCase();

		let text = "";
		if (value[i] === "=") {
			i++;
			while (value[i] === " ") i++;

			if (value[i] === '"') {
				i++;
				while (i < value.length && value[i] !== '"') {
					if (value[i] === "\\" && i + 1 < value.length) i++;
					text += value[i];
					i++;
				}
				while (i < value.length && !";,".includes(value[i]!)) i++;
			} else {
				start = i;
				while (i < value.length && !";,".includes(value[i]!)) i++;
				text = value.slice(start, i).trim();
			}
		}

		if (name === "for" || name === "proto" || name === "host") {
			element[name] = text;
		}
		any ||= name !== "";

		if (i >= value.length || value[i] === ",") {
			// A comma with nothing before it stands for no proxy.
			if (any) elements.push(element);
			element = {};
			any = false;
			if (i >= value.length) return elements;
		}

		i++;
	}
}

// What the class below asks of the one that it is put on: the three as
// accessors, which every request of an adapter has them as.
interface ConnectionSide extends BartokRequest {
	get scheme(): "http" | "https";
	get rawHost(): string;
	get remoteAddress(): string | null;
}

/**
 * Extends an adapter's request class so that its requests have the public
 * values: `scheme`, `rawHost`, and `remoteAddress` from the `origin` and
 * from the trusted proxies, and `toURL()` and `toWebRequest()` with those
 * values. The connection's own values come from the given class, which is
 * only read where they are needed.
 *
 * An adapter creates the class once, when it receives the options, and only
 * when {@link createForwarding} returns a value. So a server without a
 * configured proxy or origin keeps its requests unchanged.
 *
 * `scheme`, `rawHost`, and `remoteAddress` must be accessors of the given
 * class, not fields.
 */
export function behindProxy<
	Base extends abstract new (...args: any[]) => ConnectionSide,
>(Base: Base, forwarding: Forwarding): Base {
	const { scheme, host, addressOf, schemeOf, hostOf } = forwarding;

	abstract class BehindProxy extends Base {
		override get scheme(): "http" | "https" {
			if (scheme !== undefined) return scheme;

			return (
				(schemeOf && schemeOf(this.headers, super.remoteAddress)) ??
				super.scheme
			);
		}

		override get rawHost(): string {
			if (host !== undefined) return host;

			return (
				(hostOf && hostOf(this.headers, super.remoteAddress)) ?? super.rawHost
			);
		}

		override get remoteAddress(): string | null {
			const peer = super.remoteAddress;
			return addressOf ? addressOf(this.headers, peer) : peer;
		}

		// A runtime's own request has the URL that the runtime made, of the
		// connection: one is made of what the public sees.
		override toWebRequest(path?: string): Request {
			return super.toWebRequest(path ?? this.path);
		}
	}

	return BehindProxy;
}
