import { compileRouteMatcher } from "@bartokjs/bartok/compiler";
import { serve } from "@bartokjs/bartok/serve";
import { app } from "./app.ts";

// On the `PORT` of the environment, or on 3000.
serve(app.createHandler({ compileMatcher: compileRouteMatcher }));
