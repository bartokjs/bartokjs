// The links, which stand in for a database.
export interface ShortLink {
	slug: string;
	url: string;
}

export const links: ShortLink[] = [
	{ slug: "docs", url: "https://www.fastly.com/documentation/guides/compute/" },
	{ slug: "bartok", url: "https://github.com/bartokjs/bartok" },
	{ slug: "mdn", url: "https://developer.mozilla.org/" },
];
