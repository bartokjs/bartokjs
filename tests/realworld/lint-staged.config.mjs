export default {
	"{{src,api-test}/**/*,*}.ts?(x)": [
		() => "tsc -p tsconfig.json --noEmit",
		"eslint --max-warnings 0",
		"vitest related --run",
	],
	"*": "prettier --ignore-unknown --write",
};
