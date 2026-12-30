// What the page's later examples import as "./rich.ts": the codec of its
// first example.
import { defineCodec } from "bartokjs/client";
import { parse, stringify } from "devalue";

export const rich = defineCodec({
	contentType: "application/vnd.devalue",
	encode: (value) => stringify(value),
	decode: (body) => parse(new TextDecoder().decode(body)) as unknown,
});
