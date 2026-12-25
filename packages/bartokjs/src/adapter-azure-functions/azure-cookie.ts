/**
 * Cookie of a response, as Azure Functions takes one. The `Cookie` of
 * `@azure/functions` is compatible with it.
 */
export interface AzureCookie {
	name: string;
	value: string;
	domain?: string;
	path?: string;
	expires?: Date;
	secure?: boolean;
	httpOnly?: boolean;
	sameSite?: "Strict" | "Lax" | "None";
	maxAge?: number;
}

const SAME_SITE = { strict: "Strict", lax: "Lax", none: "None" } as const;

/**
 * Parses the value of a `Set-Cookie` header into a cookie for Azure
 * Functions.
 *
 * The value is decoded, because Azure encodes it again when it writes the
 * header: one that was percent-encoded arrives as it was written, and any
 * other arrives encoded, which a reader that decodes does not see. An
 * attribute that Azure's cookie has no property for is left out, and so is
 * one whose value is not what the attribute takes.
 */
export function toAzureCookie(header: string): AzureCookie {
	const parts = header.split(";");

	const pair = parts[0]!;
	const equals = pair.indexOf("=");
	const cookie: AzureCookie = {
		name: (equals === -1 ? "" : pair.slice(0, equals)).trim(),
		value: decode((equals === -1 ? pair : pair.slice(equals + 1)).trim()),
	};

	for (let i = 1; i < parts.length; i++) {
		const part = parts[i]!;
		const at = part.indexOf("=");
		const name = (at === -1 ? part : part.slice(0, at)).trim().toLowerCase();
		const value = at === -1 ? "" : part.slice(at + 1).trim();

		switch (name) {
			case "domain":
				if (value) cookie.domain = value;
				break;
			case "path":
				if (value) cookie.path = value;
				break;
			case "expires": {
				const date = new Date(value);
				if (!Number.isNaN(date.getTime())) cookie.expires = date;
				break;
			}
			case "max-age":
				if (/^-?\d+$/.test(value)) cookie.maxAge = Number(value);
				break;
			case "secure":
				cookie.secure = true;
				break;
			case "httponly":
				cookie.httpOnly = true;
				break;
			case "samesite": {
				const sameSite =
					SAME_SITE[value.toLowerCase() as keyof typeof SAME_SITE];
				if (sameSite) cookie.sameSite = sameSite;
				break;
			}
		}
	}

	return cookie;
}

// As the cookies of a request are decoded: each run of encoded bytes by
// itself, so that one that is not UTF-8 does not take the rest with it.
function decode(text: string): string {
	if (!text.includes("%")) return text;

	return text.replace(/(?:%[\dA-F]{2})+/gi, (run) => {
		try {
			return decodeURIComponent(run);
		} catch {
			return run;
		}
	});
}
