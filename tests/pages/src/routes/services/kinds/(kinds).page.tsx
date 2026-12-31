import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["services/kinds/(kinds).page"];

const same = (mine: number, theirs: number) =>
	mine === theirs ? "the before-load's own" : "others than the before-load's";

// A load of the server has the services of its request, and one of the
// browser those that were made when the app started there.
export function serverLoad({ services, locals }: Level["serverLoad"]) {
	return {
		server: `${services.side}, ${same(services.made, locals.made)}`,
	};
}

export async function clientLoad({
	services,
	locals,
	serverData,
}: Level["clientLoad"]) {
	return {
		...(await serverData()),
		browser: `${services.side}, ${same(services.made, locals.made)}, made ${services.made} time(s)`,
	};
}

export default function KindsPage(props: Level["props"]) {
	return (
		<main>
			<p id="of-server">{`Of the ${props.server}`}</p>
			<p id="of-browser">
				{"browser" in props ? `Of the ${props.browser}` : "Not loaded yet"}
			</p>
		</main>
	);
}
