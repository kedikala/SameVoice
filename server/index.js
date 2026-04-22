import { createApp, startServer } from "./app.js";

const runtime = createApp();

startServer(runtime).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
