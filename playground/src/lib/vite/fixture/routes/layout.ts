import { chain } from "@bartokjs/bartok";
import { h, type ComponentChildren } from "preact";
import type { Levels } from "../routes.gen.ts";

export const serverHooks = chain().derive("site", () => "fixture");

export const common = { title: "Fixture" };

export default function Root(
	props: Levels["layout"]["props"] & { children: ComponentChildren },
) {
	return h("div", { id: "root", "data-title": props.title }, props.children);
}
