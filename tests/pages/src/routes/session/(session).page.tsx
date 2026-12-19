import { useForm, useRefetch } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";
import { signIn } from "../../sign-in.ts";

type Level = Levels["session/(session).page"];

export function serverLoad() {
	return { stamp: crypto.randomUUID() };
}

// A page that stays when the session ends: asking for its data again says
// so, and the reader signs in again over what the page had.
export default function SessionPage(props: Level["props"]) {
	const { refetch, error } = useRefetch({ stay: true });
	// A wrong password is a form that is refused on a page that is refused:
	// the page stays then, too.
	const form = useForm(signIn, { stay: true });

	return (
		// Where the form goes, for the test that sends it without a script.
		<main data-sign-in={form.props.action}>
			<p id="stamp">{props.stamp}</p>
			<input id="typed" />
			<button id="refetch" onClick={() => void refetch()}>
				Refetch
			</button>
			{error?.status === 401 && (
				<div id="sign-in" role="dialog">
					<p>Your session has ended</p>
					<form {...form.props}>
						<input name="password" type="password" />
						<button type="submit" disabled={form.pending}>
							Sign in again
						</button>
					</form>
					{form.error && <p id="wrong">{String(form.error.data)}</p>}
				</div>
			)}
		</main>
	);
}
