// The links, which stand in for a database.
export interface ShortLink {
	slug: string;
	url: string;
}

export const links: ShortLink[] = [
	{ slug: "docs", url: "https://vercel.com/docs/functions" },
	{ slug: "bartok", url: "https://github.com/bartokjs/bartokjs" },
	{ slug: "mdn", url: "https://developer.mozilla.org/" },
];
