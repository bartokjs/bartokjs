Deno.serve(
	{
		port: 3000,
	},
	(req) => {
		const [pathname, search] = getPathnameAndSearch(req.url);
		const method = req.method;

		if (pathname === "/" && method === "GET") {
			return new Response("Hi", {
				headers: {
					"content-type": "text/plain;charset=UTF-8",
				},
			});
		}

		if (pathname === "/json" && method === "POST") {
			return req.json().then(
				(body) =>
					new Response(JSON.stringify(body), {
						headers: {
							"Content-Type": "application/json",
						},
					}),
			);
		}

		if (pathname.startsWith("/id/") && method === "GET") {
			const id = pathname.slice(4);
			const name = new URLSearchParams(search).get("name");

			return new Response(`${id} ${name}`, {
				headers: {
					"x-powered-by": "benchmark",
				},
			});
		}

		return new Response(null, { status: 404 });
	},
);

function getPathnameAndSearch(href: string): [string, string] {
	// http:// or https://
	const pathnameStartIndex = href.indexOf("/", 8);
	const searchStartIndex = href.indexOf("?", pathnameStartIndex);
	if (searchStartIndex < 0) {
		return [href.slice(pathnameStartIndex), ""];
	}

	return [
		href.slice(pathnameStartIndex, searchStartIndex),
		href.slice(searchStartIndex),
	];
}
