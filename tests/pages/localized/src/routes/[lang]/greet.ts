import { serverMutation } from "@bartokjs/pages";
import type { Levels } from "../../routes.react.gen.ts";

const GREETINGS: Record<string, string> = {
	en: "Hello",
	tr: "Merhaba",
	fr: "Bonjour",
};

// Behind the layout of this folder, under `/_app/fn/{lang}`: the language
// is the one of the page that it is called for, which the browser knows
// from the page's address.
export const greet = serverMutation((ctx: Levels["[lang]/layout"]["ctx"]) => ({
	greeting: GREETINGS[ctx.params.lang] ?? "",
}));
