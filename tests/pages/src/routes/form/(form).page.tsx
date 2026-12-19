import { refused, serverForm } from "@bartokjs/pages";
import { useForm } from "@bartokjs/react";

// What was typed is given back to a form that was not taken, where the
// browser sent it by itself: but for the secret.
const feedback = serverForm(
	(_ctx, form) =>
		form.get("name") === "correct"
			? { message: "Thank you for your feedback!" }
			: refused(422, "Incorrect name"),
	{ keepValues: ["name", "note"] },
);

export default function FormPage() {
	const form = useForm(feedback);

	return (
		<main>
			<form {...form.props}>
				<input name="name" defaultValue={form.values.get("name")} />
				<input name="note" defaultValue={form.values.get("note")} />
				<input name="secret" type="password" />
				<button type="submit" disabled={form.pending}>
					Send
				</button>
			</form>
			{form.error && <p id="error">{String(form.error.data)}</p>}
			{form.data && <p id="thanks">{form.data.message}</p>}
		</main>
	);
}
