import app from "./app.js";
import { env } from "./config/env.js";
import { initIndexes } from "./config/database.js";

app.listen(env.port, async () => {
  console.log(`PizzaHub server listening on http://localhost:${env.port}`);
  try {
    await initIndexes();
    console.log("MongoDB connected; indexes ensured");
  } catch (err) {
    console.error("MongoDB unavailable at startup (will retry on request):", (err as Error).message);
  }
});
