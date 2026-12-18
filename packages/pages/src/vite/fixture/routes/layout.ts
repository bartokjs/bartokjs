import { chain } from "bartokjs";
import { h, type ComponentChildren } from "preact";
import type { Levels } from "../routes.gen.ts";

export const serverHooks = chain().derive("site", () => "fixture");

export const common = { title: "Fixture" };

export const head: Levels["layout"]["head"] = {
	htmlAttributes: { lang: "en" },
	htmlClassNames: { fixture: true },
};

export default function Root(
	props: Levels["layout"]["props"] & { children: ComponentChildren },
) {
	return h("div", { id: "root", "data-title": props.title }, props.children);
}
