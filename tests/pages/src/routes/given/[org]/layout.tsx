import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["given/[org]/layout"];

// It has what the layout outside gave, and gives a `tenant` of its own.
export function serverBeforeLoad({
	params,
	locals,
}: Level["serverBeforeLoad"]) {
	return {
		tenant: "inner",
		org: { name: params.org.toUpperCase(), under: locals.tenant },
	};
}

export function serverLoad({ locals }: Level["serverLoad"]) {
	return {
		orgName: locals.org.name,
		inner: `${locals.tenant}, under ${locals.org.under}, ${locals.plan}`,
	};
}

export default function GivenOrgLayout(
	props: Level["props"] & { children: ReactNode },
) {
	return (
		<section>
			<p id="given-inner">{`The inner layout was given ${props.inner}`}</p>
			{props.children}
		</section>
	);
}
