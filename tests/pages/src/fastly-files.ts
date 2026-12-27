import { PublisherServer } from "@fastly/compute-js-static-publish";
// oxlint-disable-next-line import/extensions
import rc from "../static-publish.rc.js";

/**
 * The browser's files of what was built for Fastly Compute, where there is
 * no disk: from the KV Store that Fastly's static publisher filled, with
 * the headers that `staticFiles()` gives each kind of file where the app
 * sends them from a disk.
 *
 * @returns A function that gives the response for a request that names a
 * file, and `null` for any other.
 */
export function publishedFiles(): (
	request: Request,
) => Promise<Response | null> {
	const files = PublisherServer.fromStaticPublishRc(rc);

	return async (request) => {
		const file = await files.serveRequest(request, {
			fallback: false,
			healthCheck: false,
		});
		if (!file) return null;

		const { pathname } = new URL(request.url);
		file.headers.set(
			"cache-control",
			pathname.startsWith("/_app/assets/")
				? "public, max-age=31536000, immutable"
				: pathname.startsWith("/_app/data/") ||
					  file.headers.get("content-type")?.startsWith("text/html")
					? "public, max-age=0, must-revalidate"
					: "public, max-age=3600",
		);
		// The publisher sends a compressed copy to a client that takes one.
		file.headers.append("vary", "accept-encoding");
		return file;
	};
}
