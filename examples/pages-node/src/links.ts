// The links, which stand in for a database. Only load functions import
// this module, so it isn't in the browser's bundle.
export interface ShortLink {
	slug: string;
	url: string;
	visits: number;
}

export const links: ShortLink[] = [
	{
		slug: "docs",
		url: "https://developers.cloudflare.com/workers/",
		visits: 42,
	},
	{ slug: "vite", url: "https://vite.dev/", visits: 17 },
	{ slug: "react", url: "https://react.dev/", visits: 8 },
];
