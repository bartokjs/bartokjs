export default {
	"{src/**/*,*}.ts?(x)": [
		() => "tsc -p tsconfig.json --noEmit",
		"eslint --max-warnings 0",
		"vitest related --run",
	],
	// The list of what is not formatted is the root's: Prettier would look
	// for one in this folder, where it is run. The written matcher
	// (`*.gen.ts`) is in it.
	"*": "prettier --ignore-unknown --write --ignore-path ../../.prettierignore",
};
