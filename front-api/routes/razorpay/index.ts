import { createHono } from "@front-api/lib/hono";

import webhook from "./webhook";

// Mounted at /api/razorpay.
const app = createHono();

app.route("/webhook", webhook);

export default app;
