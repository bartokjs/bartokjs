import { QueryClient } from "@tanstack/react-query";
import { serverQuery } from "@bartokjs/pages";
import type { Levels } from "../../routes.react.gen.ts";

export const PROVERB = "Slow & steady <wins> the race";

/**
 * What the browser asks when it has to: after a navigation, where no
 * document brought the query. It is behind the plugin's hooks, as every
 * function of the server is.
 */
export const proverb = serverQuery((ctx: Levels["layout"]["ctx"]) => {
	if (!(ctx.queries instanceof QueryClient)) {
		throw new Error("The plugin's hooks did not run");
	}

	return PROVERB;
});
