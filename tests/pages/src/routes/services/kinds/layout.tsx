import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["services/kinds/layout"];

// A before-load of each side, which keeps which services it was given: the
// loads further in say whether theirs are the same ones.
export function serverBeforeLoad({ services }: Level["serverBeforeLoad"]) {
	return { made: services.made };
}

export function clientBeforeLoad({ services }: Level["clientBeforeLoad"]) {
	return { made: services.made };
}

export default function KindsLayout(props: { children: ReactNode }) {
	return <section>{props.children}</section>;
}
