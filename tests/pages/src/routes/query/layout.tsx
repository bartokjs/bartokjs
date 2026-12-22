import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { chain } from "bartokjs";
import { cookie } from "bartokjs/cookie";
import { useState, type ReactNode } from "react";

// A jar of cookies for the pages and the functions of this folder: the
// notes are kept in a cookie, since not every platform lets a server keep
// anything in its memory from one request to the next.
export const serverHooks = chain().use(cookie({ secure: false }));

// TanStack Query around the pages of this folder, with the functions of
// the server as what its queries and mutations ask.
export default function QueryLayout(props: { children: ReactNode }) {
	// Made with the component: on the server each request has its own, and
	// in the browser it stays while the reader goes from page to page.
	const [client] = useState(
		() =>
			new QueryClient({
				defaultOptions: { queries: { staleTime: 60_000, retry: false } },
			}),
	);

	return (
		<QueryClientProvider client={client}>
			<section id="query">{props.children}</section>
		</QueryClientProvider>
	);
}
