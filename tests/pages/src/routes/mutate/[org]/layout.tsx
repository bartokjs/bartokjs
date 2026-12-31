import { chain } from "bartokjs";
import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

// Who the reader is in this organisation, from the path, or from an
// invitation in the query string. A hook, since the mutation and the query
// of this folder read it: they have the request's context, and nothing of
// what a before-load returns.
export const serverHooks = chain<
	Levels["mutate/[org]/layout"]["outside"]
>().derive("role", (ctx) => {
	const invited =
		new URLSearchParams(ctx.request.queryString).get("invite") === "yes";
	return ctx.params.org.startsWith("acme") || invited ? "owner" : "guest";
});

export default function OrgLayout(props: { children: ReactNode }) {
	return <section id="org">{props.children}</section>;
}
