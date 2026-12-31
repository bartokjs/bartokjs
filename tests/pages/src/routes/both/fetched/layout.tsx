import { createClient } from "bartokjs/client";
import type { ReactNode } from "react";
import type { api } from "../../../api.ts";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/fetched/layout"];

// A typed client of the app's own API for the loads under this layout,
// with the `fetch` of the argument: the browser's for a navigation, and
// one that asks the app itself, for the visitor, on the server.
export function beforeLoad({ fetch }: Level["beforeLoad"]) {
	return { api: createClient<typeof api>({ fetch }) };
}

export default function FetchedLayout(props: { children: ReactNode }) {
	return <section>{props.children}</section>;
}
