import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

// Who the reader is in this organisation, from the path.
export function serverBeforeLoad(ctx: Levels["mutate/[org]/layout"]["before"]) {
	return { role: ctx.params.org.startsWith("acme") ? "owner" : "guest" };
}

export default function OrgLayout(props: { children: ReactNode }) {
	return <section id="org">{props.children}</section>;
}
