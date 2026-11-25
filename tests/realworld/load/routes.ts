// The routes of the RealWorld app with how often each is asked for, from
// the user's notes on a realistic load. The pages (the paths outside /api)
// are part of the load so that the router has to tell them apart; they are
// served by stand-ins.

export interface WeightedRoute {
	method: "GET" | "POST" | "PUT" | "DELETE";
	/** In the syntax of the load generator: a parameter is `:name`. */
	path: string;
	desc: string;
	auth: "required" | "optional" | "none";
	/** How often the route is asked for, against the others. */
	weight: number;
}

export const routes: WeightedRoute[] = [
	{
		method: "GET",
		path: "/",
		desc: "Home page",
		auth: "optional",
		weight: 100,
	},
	{
		method: "GET",
		path: "/login",
		desc: "Login page",
		auth: "none",
		weight: 5,
	},
	{
		method: "GET",
		path: "/register",
		desc: "Register page",
		auth: "none",
		weight: 3,
	},
	{
		method: "GET",
		path: "/settings",
		desc: "Settings page",
		auth: "required",
		weight: 2,
	},
	{
		method: "GET",
		path: "/editor",
		desc: "New article page",
		auth: "required",
		weight: 3,
	},
	{
		method: "GET",
		path: "/editor/:slug",
		desc: "Edit article page",
		auth: "required",
		weight: 2,
	},
	{
		method: "GET",
		path: "/article/:slug",
		desc: "Article page",
		auth: "optional",
		weight: 80,
	},
	{
		method: "GET",
		path: "/profile/:username",
		desc: "Profile page",
		auth: "optional",
		weight: 15,
	},
	{
		method: "GET",
		path: "/profile/:username/favorites",
		desc: "Profile favorites page",
		auth: "optional",
		weight: 5,
	},
	{
		method: "POST",
		path: "/api/users/login",
		desc: "Login",
		auth: "none",
		weight: 5,
	},
	{
		method: "POST",
		path: "/api/users",
		desc: "Register",
		auth: "none",
		weight: 2,
	},
	{
		method: "GET",
		path: "/api/user",
		desc: "Get current user",
		auth: "required",
		weight: 15,
	},
	{
		method: "PUT",
		path: "/api/user",
		desc: "Update current user",
		auth: "required",
		weight: 1,
	},
	{
		method: "GET",
		path: "/api/profiles/:username",
		desc: "Get profile",
		auth: "optional",
		weight: 20,
	},
	{
		method: "POST",
		path: "/api/profiles/:username/follow",
		desc: "Follow user",
		auth: "required",
		weight: 3,
	},
	{
		method: "DELETE",
		path: "/api/profiles/:username/follow",
		desc: "Unfollow user",
		auth: "required",
		weight: 1,
	},
	{
		method: "GET",
		path: "/api/articles",
		desc: "List articles",
		auth: "optional",
		weight: 120,
	},
	{
		method: "GET",
		path: "/api/articles/feed",
		desc: "Feed articles from followed users",
		auth: "required",
		weight: 40,
	},
	{
		method: "GET",
		path: "/api/articles/:slug",
		desc: "Get article",
		auth: "none",
		weight: 82,
	},
	{
		method: "POST",
		path: "/api/articles",
		desc: "Create article",
		auth: "required",
		weight: 3,
	},
	{
		method: "PUT",
		path: "/api/articles/:slug",
		desc: "Update article",
		auth: "required",
		weight: 2,
	},
	{
		method: "DELETE",
		path: "/api/articles/:slug",
		desc: "Delete article",
		auth: "required",
		weight: 1,
	},
	{
		method: "POST",
		path: "/api/articles/:slug/comments",
		desc: "Add comment to article",
		auth: "required",
		weight: 8,
	},
	{
		method: "GET",
		path: "/api/articles/:slug/comments",
		desc: "Get comments for article",
		auth: "optional",
		weight: 80,
	},
	{
		method: "DELETE",
		path: "/api/articles/:slug/comments/:id",
		desc: "Delete comment",
		auth: "required",
		weight: 1,
	},
	{
		method: "POST",
		path: "/api/articles/:slug/favorite",
		desc: "Favorite article",
		auth: "required",
		weight: 10,
	},
	{
		method: "DELETE",
		path: "/api/articles/:slug/favorite",
		desc: "Unfavorite article",
		auth: "required",
		weight: 3,
	},
	{
		method: "GET",
		path: "/api/tags",
		desc: "Get all tags",
		auth: "none",
		weight: 100,
	},
];
