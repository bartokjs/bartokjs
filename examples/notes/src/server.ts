import { compileRouteMatcher } from "bartokjs/compiler";
import { serve } from "bartokjs/serve";
import { app } from "./app.ts";

// On the `PORT` of the environment, or on 3000.
serve(app.createHandler({ compileMatcher: compileRouteMatcher }));
