import { redirect } from "@bartokjs/pages";
import type { ReactNode } from "react";

// A guard of the browser's: what it knows is all that there is.
export function clientBeforeLoad() {
	if (localStorage.getItem("signed-in") !== "yes") {
		return redirect("/?from=private");
	}

	return {};
}

export default function PrivateLayout(props: { children: ReactNode }) {
	return <section id="private">{props.children}</section>;
}
