Bun.serve({
	port: 3000,
	routes: {
		"/": (req) => {
			if (req.method !== "GET") {
				return notFound();
			}

			return new Response("Hi");
		},
		"/id/:id": (req) => {
			if (req.method !== "GET") {
				return notFound();
			}

			const [, search] = getPathnameAndSearch(req.url);
			const name = new URLSearchParams(search).get("name");

			return new Response(`${req.params.id} ${name}`, {
				headers: {
					"x-powered-by": "benchmark",
				},
			});
		},
		"/json": (req) => {
			if (req.method !== "POST") {
				return notFound();
			}

			return req.json().then(
				(body) =>
					new Response(JSON.stringify(body), {
						headers: {
							"Content-Type": "application/json",
						},
					}),
			);
		},
	},
});

function notFound() {
	return new Response(null, {
		status: 404,
	});
}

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
