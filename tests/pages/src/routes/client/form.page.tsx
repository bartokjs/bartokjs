import { refused, serverForm } from "@bartokjs/pages";
import { useForm } from "@bartokjs/react";

const feedback = serverForm((_ctx, form) =>
	form.get("name") === "correct"
		? { message: "Thank you for your feedback!" }
		: refused(422, "Incorrect name"),
);

// A form of a page that the browser renders: there is none before the
// script runs, which sends it.
export default function ClientFormPage() {
	const form = useForm(feedback);

	return (
		<main>
			<form {...form.props}>
				<input name="name" />
				<button type="submit" disabled={form.pending}>
					Send
				</button>
			</form>
			{form.error && <p id="error">{String(form.error.data)}</p>}
			{form.data && <p id="thanks">{form.data.message}</p>}
		</main>
	);
}
