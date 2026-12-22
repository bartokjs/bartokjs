// The links, which stand in for a database.
export interface ShortLink {
	slug: string;
	url: string;
}

export const links: ShortLink[] = [
	{
		slug: "docs",
		url: "https://docs.aws.amazon.com/lambda/latest/dg/urls-configuration.html",
	},
	{ slug: "bartok", url: "https://github.com/bartokjs/bartok" },
	{ slug: "mdn", url: "https://developer.mozilla.org/" },
];
