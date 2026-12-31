import { ServerCallError } from "@bartokjs/pages";
import { Link } from "@bartokjs/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Levels } from "../../routes.react.gen.ts";
import { addNote, clearNotes, found, notes, notesOf } from "./notes.ts";

type Level = Levels["query/(query).page"];

// The server renders the page with the notes, by its own function.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	return { notes: notesOf(ctx) };
}

export default function QueryPage(props: Level["props"]) {
	const client = useQueryClient();
	// What the server loaded is what the query begins with, and the browser
	// asks the function of the server from then on.
	const list = useQuery({
		queryKey: ["notes"],
		queryFn: ({ signal }) => notes(undefined, { signal }),
		initialData: props.notes,
	});

	const [text, setText] = useState("");
	const add = useMutation({
		mutationFn: (note: string) => addNote({ text: note }),
		onSuccess: () => client.invalidateQueries({ queryKey: ["notes"] }),
	});
	const clear = useMutation({
		mutationFn: () => clearNotes(),
		onSuccess: () => client.invalidateQueries({ queryKey: ["notes"] }),
	});

	const [word, setWord] = useState("");
	const search = useQuery({
		queryKey: ["found", word],
		queryFn: ({ signal }) => found({ text: word }, { signal }),
		enabled: word !== "",
	});

	return (
		<main>
			<h1>Notes</h1>
			<ul id="notes">
				{list.data.map((note, index) => (
					<li key={index}>{note}</li>
				))}
			</ul>
			<p id="count">{list.data.length} notes</p>
			<input
				id="text"
				value={text}
				onChange={(event) => setText(event.currentTarget.value)}
			/>
			<button id="add" onClick={() => add.mutate(text)}>
				Add
			</button>
			<button id="clear" onClick={() => clear.mutate()}>
				Clear
			</button>
			<p id="added">
				{add.isPending
					? "adding"
					: add.isError
						? add.error instanceof ServerCallError
							? `refused ${add.error.status} ${JSON.stringify(add.error.data)}`
							: `threw ${String(add.error)}`
						: add.isSuccess
							? `added, ${add.data.count} now`
							: ""}
			</p>
			<input
				id="word"
				value={word}
				onChange={(event) => setWord(event.currentTarget.value)}
			/>
			<p id="found">
				{search.data
					? `${search.data.word}: ${search.data.notes.join(", ")}`
					: ""}
			</p>
			<p>
				<Link id="to-dehydrated" href="/query/dehydrated">
					The same, dehydrated
				</Link>
			</p>
		</main>
	);
}
