// The links, which stand in for a database.
export interface ShortLink {
	slug: string;
	url: string;
}

export const links: ShortLink[] = [
	{ slug: "docs", url: "https://github.com/uNetworking/uWebSockets.js" },
	{ slug: "bartok", url: "https://github.com/bartokjs/bartokjs" },
	{ slug: "mdn", url: "https://developer.mozilla.org/" },
];
