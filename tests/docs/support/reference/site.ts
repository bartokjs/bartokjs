// The addresses of the page on localized routes, as its first example
// exports them.
import { addresses, byLanguage } from "bartokjs/localized-routes";

export const site = addresses(
	byLanguage({
		languages: {
			en: {},
			es: {
				paths: {
					"/about": "/acerca-de",
					"/products/{id}": "/productos/{id}",
				},
			},
		},
	}),
);
