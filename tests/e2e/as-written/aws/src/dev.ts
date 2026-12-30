import { serve } from "bartokjs/serve";
import { app } from "./app.ts";

// The app in a server on Node, for development. On the `PORT` of the
// environment, or on 3000.
serve(app);
