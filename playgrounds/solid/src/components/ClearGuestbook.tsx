import { redirect, serverForm } from "@bartokjs/pages";
import { entries } from "../guestbook.ts";
import { useForm } from "../renderer/index.ts";

// A server form beside the component that sends it, in a module outside
// the folder of the pages: it counts as one of that folder itself, so a
// form can be sent to it from every page. It answers with a redirect to
// where it came from, which is what follows a form that changed something.
const clear = serverForm(() => {
	entries.length = 0;
	return redirect("/guestbook", { status: 303 });
});

export function ClearGuestbook() {
	const form = useForm(clear);
	return (
		<form {...form.props}>
			<button disabled={form.pending}>Clear the guestbook</button>
		</form>
	);
}
