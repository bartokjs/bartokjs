// The links are a file of the site, `public/links.json`, which stands in
// for an API.
export interface ShortLink {
	slug: string;
	url: string;
	visits: number;
}

export async function fetchLinks(signal: AbortSignal): Promise<ShortLink[]> {
	const response = await fetch("/links.json", { signal });
	if (!response.ok) throw new Error(`/links.json: ${response.status}`);
	return (await response.json()) as ShortLink[];
}
