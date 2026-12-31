import { refused } from "@bartokjs/pages";
import type { ReactNode } from "react";
import type { Levels } from "../../routes.react.gen.ts";

// Only a reader with a session sees what is in this folder.
export function serverBeforeLoad({
	ctx,
}: Levels["session/layout"]["serverBeforeLoad"]) {
	const cookie = ctx.request.headers.get("cookie") ?? "";
	if (!cookie.includes("session=in")) return refused(401, "Signed out");
}

export default function SessionLayout(props: { children: ReactNode }) {
	return <section id="session">{props.children}</section>;
}
