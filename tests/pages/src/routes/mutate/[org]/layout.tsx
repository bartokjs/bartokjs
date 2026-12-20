import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

// Who the reader is in this organisation, from the path, or from an
// invitation in the query string.
export function serverBeforeLoad(ctx: Levels["mutate/[org]/layout"]["before"]) {
	const invited =
		new URLSearchParams(ctx.request.queryString).get("invite") === "yes";
	return {
		role: ctx.params.org.startsWith("acme") || invited ? "owner" : "guest",
	};
}

export default function OrgLayout(props: { children: ReactNode }) {
	return <section id="org">{props.children}</section>;
}
