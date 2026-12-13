export default {
	"{{src,fastify,hono,elysia,api-test,load}/**/*,*}.ts?(x)": [
		() => "tsc -p tsconfig.json --noEmit",
		"eslint --max-warnings 0",
		"vitest related --run",
	],
	"*": "prettier --ignore-unknown --write",
};
