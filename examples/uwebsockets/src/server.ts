import { serve } from "@bartokjs/uwebsockets";
import { app } from "./app.ts";

// On the `PORT` of the environment, or on 3000.
serve(app);
