import { For, Show } from "solid-js";
import { refused, serverForm } from "@bartokjs/pages";
import type { StandardSchema } from "bartokjs";
import { ClearGuestbook } from "../../components/ClearGuestbook.tsx";
import { entries, type Entry } from "../../guestbook.ts";
import { useForm } from "../../renderer/index.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["guestbook/(guestbook).page"];

export const head: Level["head"] = ({ entries }) => ({
	title: `Guestbook (${entries.length}) | Pages with Solid`,
});

export function serverLoad() {
	return { entries: [...entries] };
}

// What a form has to have to be an entry. A schema is given the form
// itself: this one is written by hand, and a library that reads forms has
// such schemas too.
const NewEntry: StandardSchema<FormData, Entry> = {
	"~standard": {
		version: 1,
		vendor: "playground",
		validate(value) {
			const form = value as FormData;
			const name = String(form.get("name") ?? "").trim();
			const text = String(form.get("text") ?? "").trim();
			const issues = [
				...(name ? [] : [{ message: "Who are you?", path: ["name"] }]),
				...(text ? [] : [{ message: "Say something", path: ["text"] }]),
			];
			return issues.length > 0 ? { issues } : { value: { name, text } };
		},
	},
};

// A server form: a function of the server that the form below is sent to,
// with scripts in the browser or without. It runs before the page's load,
// so the page that answers has the new entry. It is not exported, and the
// browser is given its name alone.
const sign = serverForm(NewEntry, (_ctx: Level["ctx"], entry) => {
	if (entries.length >= 5) return refused(409, "The guestbook is full");

	entries.push(entry);
	return { place: entries.length };
});

export default function GuestbookPage(props: Level["props"]) {
	const form = useForm(sign);
	const issue = (field: string) =>
		form.error?.issues?.find((issue) => issue.path?.[0] === field)?.message;

	return (
		<main>
			<h1>Guestbook</h1>
			<ul id="entries">
				<For each={props.entries}>
					{(entry) => (
						<li>
							<b>{entry.name}</b>: {entry.text}
						</li>
					)}
				</For>
			</ul>

			<form {...form.props}>
				<p>
					<label>
						Name <input name="name" />
					</label>{" "}
					<em>{issue("name")}</em>
				</p>
				<p>
					<label>
						Text <input name="text" />
					</label>{" "}
					<em>{issue("text")}</em>
				</p>
				<button disabled={form.pending}>Sign</button>
			</form>

			<Show when={form.data}>
				{(data) => <p id="signed">You are number {data().place}.</p>}
			</Show>
			<Show when={form.error?.data}>
				{(data) => <p id="refused">{data()}</p>}
			</Show>

			<ClearGuestbook />
		</main>
	);
}
