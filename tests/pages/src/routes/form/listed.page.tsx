import { refused, serverForm } from "@bartokjs/pages";
import { useForm } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["form/listed.page"];

const add = serverForm((_ctx, form) =>
	form.get("name") === "correct"
		? { added: true }
		: refused(422, "Incorrect name"),
);

export function serverLoad() {
	return { stamp: crypto.randomUUID() };
}

// A form on a page with data of the server, which is another each time that
// it is loaded: what a server of another build answers is not shown here.
export default function ListedPage(props: Level["props"]) {
	const form = useForm(add);

	return (
		<main>
			<p id="stamp">{props.stamp}</p>
			<form {...form.props}>
				<input name="name" />
				<button type="submit" disabled={form.pending}>
					Add
				</button>
			</form>
			{form.error && <p id="error">{String(form.error.data)}</p>}
		</main>
	);
}
