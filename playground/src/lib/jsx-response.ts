import fs from "node:fs";
import {
	BartokResponse,
	TYPED_RESPONSE,
	type BaseContext,
	type TypedResponse,
	type TypedResponseOptions,
} from "@bartokjs/bartok";
import renderToString from "preact-render-to-string";
import type { JSX } from "preact/jsx-runtime";
import type { Manifest } from "vite";
import viteDevServer from "vavite:vite-dev-server";

const HTML_TYPE = "text/html;charset=UTF-8";

export class JsxResponse<const Status extends number = 200>
	extends BartokResponse<Status>
	implements TypedResponse<JSX.Element, Status, typeof HTML_TYPE, string>
{
	static {
		(this.prototype as any)[TYPED_RESPONSE] = true;
	}

	declare readonly [TYPED_RESPONSE]: true;
	declare readonly $clientBody?: string;
	declare contentType: typeof HTML_TYPE;

	typedBody: JSX.Element;

	constructor(body: JSX.Element, options?: TypedResponseOptions<Status>) {
		super(null, options);
		this.typedBody = body;
		this.contentType = own(this, HTML_TYPE, options?.headers !== undefined);
	}

	async serialize(ctx: BaseContext): Promise<this> {
		this.body = await render(ctx, this.typedBody);
		return this;
	}
}

export function jsx<Status extends number = 200>(
	element: JSX.Element,
	options?: TypedResponseOptions<Status>,
): JsxResponse<Status> {
	return new JsxResponse(element, options);
}

// Read the client manifest in production to figure out the path to the client entry file
const manifest: Manifest | null =
	import.meta.env.COMMAND === "build"
		? // Assuming current directory is the project root
			(JSON.parse(
				fs.readFileSync("./dist/client/.vite/manifest.json", "utf-8"),
			) as Manifest)
		: null;

async function render(ctx: BaseContext, element: JSX.Element): Promise<string> {
	let clientEntryPath: string;
	if (import.meta.env.COMMAND === "build") {
		// In production we'll figure out the path to the client entry file using the manifest
		// The manifest has it without a slash in front, which would only work
		// for a page at the top level
		clientEntryPath = "/" + manifest!["src/entry.client.tsx"]!.file;

		// In a real application we would also use the manifest to generate
		// preload links for assets needed for the rendered page
	} else {
		// In development, we can simply refer to the source file name
		clientEntryPath = "/src/entry.client.tsx";
	}

	// TODO: Pass component and props separately
	const props = element.props.children.props;

	let page = `<!DOCTYPE html><html lang="en">
		<head>
			<meta charset="UTF-8">
			<title>Bartok</title>
		</head>
		<body>
			<div id="root">${renderToString(element)}</div>
			<script id="props" type="json">${
				// TODO: Escape special characters
				JSON.stringify(props)
			}</script>
			<script type="module" src="${clientEntryPath}"></script>
		</body>
	</html>`;

	if (viteDevServer) {
		// This will inject the Vite client and Preact's fast refresh in development
		page = await viteDevServer.transformIndexHtml(ctx.request.path, page);
	}

	return page;
}

/**
 * Gives a typed response its content type, and refuses one among the
 * headers it was given: the type would not know about it.
 *
 * To look, the headers are created here and not when they are first read,
 * so the error comes from where the response is made. Nothing is lost by
 * that: an adapter creates the headers of a response that was given any.
 */
function own<ContentType extends string | undefined>(
	response: BartokResponse,
	contentType: ContentType,
	headersGiven: boolean,
): ContentType {
	if (headersGiven) {
		const headers = response.headers;
		if (headers.has("content-type")) {
			throw new TypeError(
				contentType === undefined
					? "A response without a body cannot have a content-type header"
					: "The content type of a typed response cannot be among its headers: use the contentType option, or html()",
			);
		}

		if (contentType !== undefined) headers.set("content-type", contentType);
	}

	return contentType;
}
