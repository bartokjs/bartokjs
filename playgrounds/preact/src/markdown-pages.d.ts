// What the plugin in vite.config.ts makes of a page that is a Markdown
// file.
declare module "*.page.md" {
	import type { HeadOf, MarkupHandle } from "@bartokjs/pages";
	import type { VNode } from "preact";

	export function serverLoad(): { body: MarkupHandle };
	export const head: HeadOf;
	export default function MarkdownPage(props: { body: MarkupHandle }): VNode;
}
