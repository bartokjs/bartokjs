// What the examples import as "./pool.ts": a stand-in for a pool of
// database connections.
export interface Connection {
	query(sql: string): Promise<unknown[]>;
	release(): void;
}

export const pool = {
	open: 0,
	async connect(): Promise<Connection> {
		pool.open++;
		return {
			query: async () => [{ slug: "docs" }],
			release() {
				pool.open--;
			},
		};
	},
};
