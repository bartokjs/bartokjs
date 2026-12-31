import { Link } from "@bartokjs/react";
import {
	dehydrate,
	HydrationBoundary,
	QueryClient,
	useQuery,
	useSuspenseQuery,
} from "@tanstack/react-query";
import { Suspense } from "react";
import type { Levels } from "../../routes.react.gen.ts";
import { notes, notesOf } from "./notes.ts";

type Level = Levels["query/dehydrated.page"];

// TanStack Query's own way: the server fills a client of its own with the
// queries of the page, and gives what is in it as the page's data.
export async function serverLoad({ ctx }: Level["serverLoad"]) {
	const client = new QueryClient();
	await client.query({ queryKey: ["notes"], queryFn: () => notesOf(ctx) });
	return { state: dehydrate(client) };
}

export default function DehydratedPage(props: Level["props"]) {
	return (
		<HydrationBoundary state={props.state}>
			<Notes />
		</HydrationBoundary>
	);
}

function Notes() {
	const list = useQuery({
		queryKey: ["notes"],
		queryFn: ({ signal }) => notes(undefined, { signal }),
	});

	return (
		<main>
			<h1>Dehydrated notes</h1>
			<p id="state">{list.isPending ? "waiting" : "there"}</p>
			<ul id="notes">
				{list.data?.map((note, index) => (
					<li key={index}>{note}</li>
				))}
			</ul>
			<Suspense fallback={<p id="suspended">waiting</p>}>
				<Count />
			</Suspense>
			<p>
				<Link id="to-notes" href="/query">
					Back
				</Link>
			</p>
		</main>
	);
}

// A query that a part of the page would wait for. It is in the client
// already, so nothing waits and nothing is asked: on the server too, where
// a function of the server is not to be called.
function Count() {
	const { data } = useSuspenseQuery({
		queryKey: ["notes"],
		queryFn: ({ signal }) => notes(undefined, { signal }),
	});

	return <p id="suspended">{`${data.length} in all`}</p>;
}
