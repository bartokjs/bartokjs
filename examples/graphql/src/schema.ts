import { createSchema } from "graphql-yoga";

export interface Note {
	id: string;
	text: string;
	author: string;
}

/** What a resolver has of the app: see `app.ts`. */
export interface GraphQLContext {
	user: string | null;
	notes: Note[];
}

export const schema = createSchema<GraphQLContext>({
	typeDefs: /* GraphQL */ `
		type Note {
			id: ID!
			text: String!
			author: String!
		}

		type Query {
			"Who the request is from, if it says."
			me: String
			notes: [Note!]!
		}

		type Mutation {
			addNote(text: String!): Note!
		}

		type Subscription {
			"Counts down to zero, a number every second."
			countdown(from: Int!): Int!
		}
	`,
	resolvers: {
		Query: {
			me: (_, __, ctx) => ctx.user,
			notes: (_, __, ctx) => ctx.notes,
		},
		Mutation: {
			addNote: (_, { text }: { text: string }, ctx) => {
				if (!ctx.user) throw new Error("Say who you are first");
				const note = {
					id: String(ctx.notes.length + 1),
					text,
					author: ctx.user,
				};
				ctx.notes.push(note);
				return note;
			},
		},
		Subscription: {
			countdown: {
				async *subscribe(_, { from }: { from: number }) {
					for (let i = from; i >= 0; i--) {
						yield { countdown: i };
						await new Promise((resolve) => setTimeout(resolve, 1000));
					}
				},
			},
		},
	},
});
