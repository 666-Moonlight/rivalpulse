import { createApp } from './app.mjs';

const app = createApp();
const { port } = app.config;

app.server.listen(port, '0.0.0.0', () => {
  console.log(
    `RivalPulse listening on http://0.0.0.0:${port} (context.dev=${app.context.mode}, creem=${app.creem.mode})`
  );
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down cleanly...`);
  app.close().then(() => process.exit(0));
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
