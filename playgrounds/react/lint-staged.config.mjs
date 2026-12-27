export default {
	"{src/**/*,*}.ts?(x)": [
		() => "tsc -p tsconfig.json --noEmit",
		"oxlint --deny-warnings",
	],
	"*": "oxfmt --no-error-on-unmatched-pattern",
};
