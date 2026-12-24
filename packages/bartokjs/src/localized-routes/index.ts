export { addresses } from "./addresses.ts";
export type {
	Address,
	AddressQuery,
	Addresses,
	AddressesOf,
	Alternate,
	HreflangLink,
} from "./addresses.ts";

export { byLanguage, bySegment } from "./by-language.ts";
export type { ByLanguageOptions, LanguageOptions } from "./by-language.ts";

export { addressMatcher } from "./matcher.ts";
export type { AddressMatch, AddressMatcher } from "./matcher.ts";

export { localizedRoutes } from "./plugin.ts";
export type { LocalizedRoutesOptions } from "./plugin.ts";
