import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import { motto } from "../../queries.ts";
import { notes } from "./notes.ts";

// A page that the browser renders (`mode` in `vite.config.ts`): nothing of
// it runs on the server, so its queries are the browser's from the start.
export default function ClientQueryPage() {
	const list = useQuery({
		queryKey: ["notes"],
		queryFn: ({ signal }) => notes(undefined, { signal }),
	});

	return (
		<main>
			<h1>Notes in a browser</h1>
			<p id="state">{list.isPending ? "waiting" : "there"}</p>
			<ul id="notes">
				{list.data?.map((note, index) => (
					<li key={index}>{note}</li>
				))}
			</ul>
			<Suspense fallback={<p id="motto">waiting</p>}>
				<Motto />
			</Suspense>
		</main>
	);
}

// A query that a part of the page waits for.
function Motto() {
	const { data } = useSuspenseQuery({
		queryKey: ["motto"],
		queryFn: ({ signal }) => motto(undefined, { signal }),
	});

	return <p id="motto">{data}</p>;
}
