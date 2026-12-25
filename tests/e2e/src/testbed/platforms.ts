// The platforms that the testbed runs on, each with what is known not to
// work there. A test of such a thing is expected to fail on that platform,
// so the day it passes is noticed.
//
// A platform with `start` is one that the tests start themselves. The others
// are deployed by hand and tested where they are, by `TEST_HOST`, with
// `TEST_PLATFORM` naming the platform: see the readme.
import { hasRuntime } from "../../../../packages/bartokjs/src/serve/fixture-runtime.ts";
import { hasCoreTools, startInFunctionsHost } from "../azure/host.ts";
import { fastlyTools, startInViceroy } from "../fastly/viceroy.ts";
import { startInFramework } from "../gcf/framework.ts";
import { hasDocker, startInLambda } from "../lambda/docker.ts";
import { here, spawned, type Target } from "./launch.ts";

export type Lacking =
	/** Files from a disk: the files of a site are the platform's to serve. */
	| "files"
	/**
	 * A path with two slashes in a row: what stands in front redirects to
	 * the path with one, or hands that one on.
	 */
	| "a path as it came"
	/**
	 * A path with the escapes that it came with: what stands in front
	 * decodes it, so a `%2F` is a slash and a `%25` a percent sign before
	 * the app is given it.
	 */
	| "a path with its escapes"
	/**
	 * A path with an encoded slash in it (`%2F`), where the rest of the
	 * escapes arrive: what stands in front writes the percent sign of that
	 * one again (`%252F`).
	 */
	| "an encoded slash in a path"
	/**
	 * A path with an encoded percent sign in it (`%252F`), where the rest
	 * of the escapes arrive: what stands in front decodes that one
	 * (`%2F`).
	 */
	| "an encoded percent sign in a path"
	/**
	 * A scheme that a client cannot say: the platform makes the URL of a
	 * request of `X-Forwarded-Proto`, as the client sent it.
	 */
	| "a scheme of its own"
	/**
	 * A query string with what is no escape in it (`%zz`): what stands in
	 * front writes it again, leaves that part out, or refuses the request.
	 */
	| "a query as it came"
	/** The length of a response that says it. */
	| "a length"
	/**
	 * The length that the response to a HEAD says: the platform says that
	 * of what it sends, which is nothing, or says none. A platform that says
	 * no length at all lacks this one too, unless it keeps one that a
	 * response says.
	 */
	| "a length of a HEAD"
	/** A response that says nothing of its type and is sent so. */
	| "an untyped response"
	/** A response whose body reaches the client while it is still made. */
	| "a response in pieces"
	/**
	 * A body that is broken off where it failed: what stands in front ends
	 * it as it would a whole one.
	 */
	| "a body that is broken off"
	/** A request whose body is read while it is still sent. */
	| "a request in pieces"
	/**
	 * A JSON body that is a string, a number, `true`, `false` or `null`:
	 * the platform reads every body before the app is called, and refuses
	 * that one itself.
	 */
	| "JSON that is no object"
	/**
	 * Cookies as the app wrote them: the platform writes the cookies of a
	 * response itself, with its own letters for the names of the attributes.
	 */
	| "cookies as they were written"
	/** The words beside a status. */
	| "a status text"
	/** Words beside a status that are not the usual ones. */
	| "a status text of its own"
	/** Word of a client that goes away. */
	| "a client that leaves"
	/** Encryption in the Web Crypto API, which a session in a cookie can use. */
	| "encryption"
	/** Anything kept in memory from one request to the next. */
	| "memory"
	/** The address of the client. */
	| "an address"
	/**
	 * A 405 of the app's own: what no route takes is handed on, and the
	 * platform's to answer.
	 */
	| "a refusal of its own"
	/**
	 * An answer of the app's own to a CORS preflight: the platform answers
	 * every preflight itself, and the app is not called.
	 */
	| "a preflight of its own"
	/** A connection that is made a WebSocket of. */
	| "WebSockets"
	/**
	 * A second request in the same process while a first is answered. The
	 * tests that need one are left out, and not expected to fail: the second
	 * request waits for the first, or goes to a process that knows nothing.
	 */
	| "two at once"
	/**
	 * Twenty requests at once, where each takes a copy of its own and an
	 * account has fewer: the test is left out, and not expected to fail,
	 * since it is the account that says how many.
	 */
	| "many at once";

export interface Platform {
	/** What `TEST_PLATFORM` names it by. */
	name: string;
	title: string;
	/** What a request has as the name of its adapter. */
	adapter: string;
	/**
	 * What `build-for` knows it by, where it is deployed: what is built so
	 * says at `/build` which build it is.
	 */
	build?: string;
	lacks?: readonly Lacking[];
	/**
	 * Whether the files of `public` are the platform's to serve, and not
	 * the app's: what is said of their type is the platform's then.
	 */
	servesFiles?: boolean;
	/**
	 * The scheme that a request has, where it is not the one that the tests
	 * come by: for a platform that takes nothing but HTTPS, behind a
	 * stand-in that is asked over HTTP.
	 */
	scheme?: "https";
	/**
	 * How many pieces a body that is sent byte by byte has to come in at
	 * least, where what stands in front puts some together.
	 * @default 3
	 */
	minChunks?: number;
	/** Why the tests cannot start it here, when they cannot. */
	missing?(): string | undefined;
	start?(): Promise<Target>;
}

const without = (command: string) => () =>
	hasRuntime(command) ? undefined : `${command} is not installed`;

// Bun reads the `paths` of a tsconfig.json when it runs a program, and
// those of this package lead to the core's source: see tsconfig.run.json.
const BUN = ["--tsconfig-override", here("../../tsconfig.run.json")];

export const platforms: Platform[] = [
	{
		name: "node",
		title: "Node",
		adapter: "node-http",
		start: () => spawned("node", [here("entry-serve.ts")]),
	},
	{
		name: "bun",
		title: "Bun",
		adapter: "bun",
		// Bun says `application/octet-stream` for bytes that say nothing, and
		// has the usual words beside a status whatever it is given.
		lacks: ["an untyped response", "a status text of its own"],
		missing: without("bun"),
		start: () => spawned("bun", [...BUN, here("entry-serve.ts")]),
	},
	{
		name: "deno",
		title: "Deno",
		adapter: "deno",
		// Deno has the usual words beside a status whatever it is given.
		lacks: ["a status text of its own"],
		missing: without("deno"),
		start: () => spawned("deno", ["run", "-A", here("entry-serve.ts")]),
	},
	{
		name: "node-on-bun",
		title: "the adapter for Node, on Bun",
		adapter: "node-http",
		missing: without("bun"),
		start: () => spawned("bun", [...BUN, here("entry-node.ts")]),
	},
	{
		name: "node-on-deno",
		title: "the adapter for Node, on Deno",
		adapter: "node-http",
		missing: without("deno"),
		start: () => spawned("deno", ["run", "-A", here("entry-node.ts")]),
	},
	{
		name: "uwebsockets",
		title: "uWebSockets.js",
		adapter: "uwebsockets",
		start: () => spawned("node", [here("entry-uwebsockets.ts")]),
	},
	{
		name: "fetch",
		title: "a function of the Fetch API, without a server",
		adapter: "fetch",
		// What a server adds to a response is not there: the length of a
		// body, the usual words beside a status. Nothing is given beside
		// the request, so nothing says an address.
		lacks: [
			"an address",
			"a length",
			"a length of a HEAD",
			"a status text",
			"files",
			"WebSockets",
		],
		async start() {
			const { default: handle } = await import("./entry-fetch.ts");
			return {
				origin: "http://bartok.test",
				fetch: (input, init) =>
					Promise.resolve(handle(new Request(input, init), undefined)),
			};
		},
	},
	{
		name: "workerd",
		title: "a worker in workerd",
		adapter: "cloudflare",
		// Through Miniflare a client that goes away is not seen, and a body
		// that failed is ended by Miniflare's own worker in front.
		lacks: ["files", "a client that leaves", "a body that is broken off"],
		start: () =>
			spawned("node", [
				here("../cloudflare/runner.ts"),
				"../testbed/entry-cloudflare.ts",
			]),
	},
	{
		name: "viceroy",
		title: "a service of Fastly Compute in Viceroy",
		adapter: "fastly",
		// A service starts anew for every request, and hears nothing of a
		// client that goes away. Its Web Crypto API signs and does not encrypt.
		lacks: [
			"files",
			"memory",
			"a client that leaves",
			"encryption",
			"a status text of its own",
			"WebSockets",
		],
		missing: () => (fastlyTools() ? undefined : "Viceroy is not installed"),
		async start() {
			const service = await startInViceroy(
				here("entry-fastly.ts"),
				fastlyTools()!,
			);
			return { origin: service.origin, fetch, stop: service.stop };
		},
	},
	{
		name: "lambda-runtime",
		title: "a function in Lambda's runtime, with a whole response",
		adapter: "aws-lambda",
		scheme: "https",
		lacks: [
			"a response in pieces",
			"a status text of its own",
			"a client that leaves",
			"two at once",
			"WebSockets",
		],
		missing: () => (hasDocker() ? undefined : "Docker is not running"),
		start: () => lambda("entry-lambda.ts"),
	},
	{
		name: "lambda-runtime-streaming",
		title: "a function in Lambda's runtime, with a streamed response",
		adapter: "aws-lambda",
		scheme: "https",
		lacks: [
			"a status text of its own",
			"a client that leaves",
			"two at once",
			"WebSockets",
		],
		missing: () => (hasDocker() ? undefined : "Docker is not running"),
		start: () => lambda("entry-lambda-streaming.ts"),
	},
	{
		name: "functions-framework",
		title: "a function in Google's Functions Framework",
		adapter: "node-http",
		// The framework is an Express app that reads every body before the
		// function is called, and its parser takes JSON that is an object or
		// an array alone. Its server hands no connection over.
		lacks: ["JSON that is no object", "WebSockets"],
		start: () => startInFramework(here("entry-gcf.ts"), "app"),
	},
	{
		name: "azure-functions-host",
		title: "a function in the Azure Functions host, with a whole response",
		adapter: "azure-functions",
		// The host says no address beside a request. Without HTTP streams it
		// hands the function a body that came with its length alone, and none
		// that came in chunks, and it takes the whole response before it sends
		// any of it, in chunks, with the usual words beside the status. An
		// encoded percent sign in a path is decoded for the function. The
		// cookies of a response that sets several are written by the host.
		// A body that fails after it began ends there, by the adapter:
		// Azure's library would answer with a 500 here, and with HTTP
		// streams leave the client waiting, and the adapter does not know
		// which of the two it is in.
		lacks: [
			"an address",
			"an encoded percent sign in a path",
			"a length",
			"a response in pieces",
			"a request in pieces",
			"a status text of its own",
			"a body that is broken off",
			"cookies as they were written",
			"a client that leaves",
			"WebSockets",
		],
		missing: () =>
			hasCoreTools()
				? undefined
				: "the Azure Functions Core Tools are not installed",
		start: () => startInFunctionsHost(false),
	},
	{
		name: "azure-functions-host-streams",
		title: "a function in the Azure Functions host, with HTTP streams",
		adapter: "azure-functions",
		// With HTTP streams the host forwards a request to a server inside
		// Azure's library, with a URL that it has written again: the percent
		// sign of an encoded slash in a path is encoded once more, and so is
		// one in a query that begins no escape. The body of a client that
		// went away is made to its end.
		lacks: [
			"an address",
			"an encoded slash in a path",
			"a query as it came",
			"a length",
			"a status text of its own",
			"a body that is broken off",
			"cookies as they were written",
			"a client that leaves",
			"WebSockets",
		],
		missing: () =>
			hasCoreTools()
				? undefined
				: "the Azure Functions Core Tools are not installed",
		start: () => startInFunctionsHost(true),
	},

	// What is deployed by hand: see the readme. What these are said to lack
	// is a guess until the tests have run there, and the guess says so.
	{
		name: "cloudflare",
		title: "a worker of Cloudflare Workers",
		adapter: "cloudflare",
		build: "cloudflare",
		servesFiles: true,
		// Seen on a deployment, 2026-12-21. A body that fails after it began
		// ends for the client as a whole one does, over HTTP/1.1 and HTTP/2.
		// A client that goes away is heard of, with the flag that
		// wrangler.jsonc has: the signal is aborted and the body is ended,
		// which was guessed not to be so.
		lacks: ["a body that is broken off"],
	},
	{
		name: "lambda-url",
		title: "a function URL of AWS Lambda, with a whole response",
		adapter: "aws-lambda",
		build: "aws",
		// Seen on a deployment, 2026-12-21, as were the two below. The
		// first four are as in the runtime: a second request went to another
		// copy while a first was answered. The others are the platform's: a
		// query with `%zz` in it is refused with a 400, the response to a
		// HEAD says a length of 0, and bytes without a type are given
		// `application/json`. Of twenty requests at once some were refused
		// with a 429, by the limit of the account.
		lacks: [
			"a response in pieces",
			"a client that leaves",
			"two at once",
			"WebSockets",
			"a query as it came",
			"a length of a HEAD",
			"an untyped response",
			"many at once",
		],
	},
	{
		name: "lambda-url-streaming",
		title: "a function URL of AWS Lambda, with a streamed response",
		adapter: "aws-lambda",
		build: "aws",
		// As the one above, but for the pieces. A response has no length (it
		// is chunked), and a body that fails after it began ends for the
		// client as a whole one does, although the function fails. The body
		// of a client that went away is made to its end.
		lacks: [
			"a client that leaves",
			"two at once",
			"WebSockets",
			"a query as it came",
			"a length",
			"a length of a HEAD",
			"an untyped response",
			"a body that is broken off",
			"many at once",
		],
	},
	{
		name: "lambda-http-api",
		title: "an HTTP API of API Gateway in front of AWS Lambda",
		adapter: "aws-lambda",
		build: "aws",
		// The function of the first, behind an HTTP API, which takes a
		// query as it came and decodes the path, twice: `%2F` and `%252F`
		// are both a slash for the app, and `//` is one. Bytes without a
		// type are given `text/plain` there, and of twenty requests at once
		// some were answered with a 503.
		lacks: [
			"a response in pieces",
			"a client that leaves",
			"two at once",
			"WebSockets",
			"a path as it came",
			"a path with its escapes",
			"a length of a HEAD",
			"an untyped response",
			"many at once",
		],
	},
	{
		name: "netlify",
		title: "a function of Netlify",
		adapter: "fetch",
		build: "netlify",
		servesFiles: true,
		// Seen on a deployment, 2026-12-21, with the function bundled
		// beforehand. The first is by the package, as on Vercel. The others
		// are the platform's: `//` arrives as `/` (no redirect), the URL of
		// a request has the scheme of a client's `X-Forwarded-Proto`, no
		// response has a length, bytes without a type are given
		// `text/plain` (with `nosniff`), and a body that fails after it
		// began ends for the client as a whole one does. A function is one
		// of AWS Lambda: a copy answers one request at a time, a second one
		// goes to another copy, and the body of a client that went away is
		// made to its end.
		lacks: [
			"WebSockets",
			"a path as it came",
			"a scheme of its own",
			"a length",
			"a length of a HEAD",
			"an untyped response",
			"a body that is broken off",
			"a client that leaves",
			"two at once",
		],
	},
	{
		name: "netlify-edge",
		title: "a function of Netlify Edge",
		adapter: "fetch",
		build: "netlify-edge",
		servesFiles: true,
		// Seen on a deployment, 2026-12-21. The first is by the entry: the
		// 405 is Netlify's. No WebSocket opens. The others are the
		// platform's: `//` arrives as `/` (no redirect), a part of a query
		// with `%zz` in it is left out and `%41` arrives as `A`, no response
		// has a length, and bytes without a type are given `text/plain`.
		// Unlike a function behind the site, it hears of a client that went
		// away, a body that fails is broken off for the client, and the
		// scheme is not a client's to say.
		lacks: [
			"a refusal of its own",
			"WebSockets",
			"a path as it came",
			"a query as it came",
			"a length",
			"a length of a HEAD",
			"an untyped response",
		],
	},
	{
		name: "vercel",
		title: "a function of Vercel",
		adapter: "fetch",
		build: "vercel",
		servesFiles: true,
		// Seen on a deployment, 2026-12-21, with the function bundled
		// beforehand. The first is by the package: it knows no way to a
		// WebSocket on Node behind the plain adapter. The others are what
		// stands in front of a function: `//` is redirected to `/` (a 308),
		// `%zz` in a query arrives as `zz`, no response has a length (it is
		// chunked, a HEAD's too), and a body that fails after it began ends
		// for the client as a whole one does. After a client went away in
		// the middle of a body, the next requests were answered by a copy
		// that had nothing in memory: whether the copy is ended or fell is
		// not known.
		lacks: [
			"WebSockets",
			"a path as it came",
			"a query as it came",
			"a length",
			"a length of a HEAD",
			"a body that is broken off",
			"a client that leaves",
		],
	},
	{
		name: "fastly",
		title: "a service of Fastly Compute",
		adapter: "fastly",
		build: "fastly",
		// Seen on a deployment, 2026-12-21. The first five are as in
		// Viceroy: a service starts anew for every request. The edge is
		// what differs: the response to a HEAD says no length, and a status
		// has no words beside it, over HTTP/1.1 either (seen with curl: the
		// tests of the words are left out over HTTPS anyway).
		lacks: [
			"files",
			"memory",
			"a client that leaves",
			"encryption",
			"WebSockets",
			"a length of a HEAD",
			"a status text",
			"a status text of its own",
		],
	},
	{
		name: "cloud-run-function",
		title: "a function of Cloud Run",
		adapter: "node-http",
		build: "google",
		// As it ran on Cloud Run on 2026-12-25. The first and the last are
		// the framework's, as on this machine. The rest is Google's front
		// end: it says `text/html` for a response that says no type, ends a
		// body that the function broke off as it ends a whole one, and tells
		// the function nothing of a client that left, whose body is made to
		// its end. It adds one entry to `X-Forwarded-For`, so the function is
		// told of one proxy (`TRUST_PROXY`).
		lacks: [
			"JSON that is no object",
			"an untyped response",
			"a body that is broken off",
			"a client that leaves",
			"WebSockets",
		],
	},
	{
		name: "azure-functions",
		title: "a function of Azure Functions, with a whole response",
		adapter: "azure-functions",
		build: "azure",
		// As it ran on Azure on 2026-12-25 (Flex Consumption, Node 24). What
		// the host lacks on this machine, and what Azure's front end does
		// beside: it makes a slash of `%2F` and of `%5C` in a path and one
		// slash of two, and answers a CORS preflight itself. A request's body
		// in chunks comes there, which the host of this machine loses. The
		// front end adds one entry to `X-Forwarded-For`, an address with a
		// port, so the function is told of one proxy (`TRUST_PROXY`) and has
		// an address then.
		lacks: [
			"a path as it came",
			"an encoded slash in a path",
			"an encoded percent sign in a path",
			"a length",
			"a response in pieces",
			"a status text of its own",
			"a body that is broken off",
			"cookies as they were written",
			"a client that leaves",
			"a preflight of its own",
			"WebSockets",
		],
	},
	{
		name: "azure-functions-streams",
		title: "a function of Azure Functions, with HTTP streams",
		adapter: "azure-functions",
		build: "azure",
		// As it ran on Azure the same day, with HTTP streams (the app
		// setting `AZURE_HTTP_STREAMS`, which the entry reads). The front end
		// does to a path what it does above, so `%2F` comes as a slash, and
		// not as `%252F` as in the host of this machine, and `%252F` comes as
		// it was sent.
		lacks: [
			"a path as it came",
			"an encoded slash in a path",
			"a query as it came",
			"a length",
			"a status text of its own",
			"a body that is broken off",
			"cookies as they were written",
			"a client that leaves",
			"a preflight of its own",
			"WebSockets",
		],
	},
];

async function lambda(entry: string): Promise<Target> {
	const running = await startInLambda(here(entry), {
		from: here("public"),
		as: "public",
	});
	return { origin: running.origin, fetch, stop: running.stop };
}

/** The platform that `TEST_PLATFORM` names. */
export function platformNamed(name: string | undefined): Platform {
	const found = platforms.find((platform) => platform.name === name);
	if (!found) {
		throw new Error(
			`TEST_PLATFORM is to name what runs at TEST_HOST, and is ${name === undefined ? "not set" : `"${name}"`}. One of: ${platforms.map((platform) => platform.name).join(", ")}`,
		);
	}
	return found;
}
