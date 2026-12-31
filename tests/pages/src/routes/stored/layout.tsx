import { redirect } from "@bartokjs/pages";
import type { ReactNode } from "react";
import type { Levels } from "../../routes.react.gen.ts";

// The before-load of the browser: it runs before the server is asked and
// before any load, gives the loads of the pages under it what they share,
// and can send the browser elsewhere without the server.
export function clientBeforeLoad(
	context: Levels["stored/layout"]["clientBeforeLoad"],
) {
	if (context.url.searchParams.has("leave")) {
		return redirect("/redirect/target");
	}

	return { stored: localStorage.getItem("client-load") ?? "nothing" };
}

export default function StoredLayout(props: { children: ReactNode }) {
	return <section id="stored-layout">{props.children}</section>;
}
