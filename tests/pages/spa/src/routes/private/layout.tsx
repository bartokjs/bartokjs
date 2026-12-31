import { NO_MATCH, redirect } from "@bartokjs/pages";
import type { ReactNode } from "react";

// A guard of the browser's: what it knows is all that there is.
export function clientBeforeLoad() {
	// To some, there is no such page.
	if (localStorage.getItem("signed-in") === "never") return NO_MATCH;

	if (localStorage.getItem("signed-in") !== "yes") {
		return redirect("/?from=private");
	}

	return {};
}

export default function PrivateLayout(props: { children: ReactNode }) {
	return <section id="private">{props.children}</section>;
}
