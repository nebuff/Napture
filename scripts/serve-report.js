// Serves the ReportPage site locally, using the real report server so the
// page, /api/config and /api/report behave like production:
//
//   npm run report            -> http://127.0.0.1:8787/
//   npm run report -- 9000    -> http://127.0.0.1:9000/
//
// ReportPage/.env is loaded when it exists (GitHub, Turnstile). Without GitHub
// auth the form still opens, but submitting reports is disabled.
const path = require('path');

const reportDir = path.join(__dirname, '..', 'ReportPage');
const { loadConfig, loadEnvFile, PUBLIC_DIR } = require(path.join(reportDir, 'lib', 'config'));
const { createReportServer } = require(path.join(reportDir, 'server'));

const env = { ...process.env };
loadEnvFile(path.join(reportDir, '.env'), env);

const rawPort = process.argv[2] || env.PORT || 8787;
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`Invalid port: ${rawPort}`);
  process.exit(1);
}

env.HOST = env.HOST || '127.0.0.1';
env.PORT = String(port);

const config = loadConfig(env);
const server = createReportServer({ config });

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Try: npm run report -- ${port + 1}`);
  } else {
    console.error(err.message);
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const authMode = config.githubAppEnabled
    ? 'GitHub App'
    : (config.githubToken ? 'token (fallback)' : 'not configured');
  console.log(`Napture report page: http://${config.host}:${config.port}/`);
  console.log(`Serving: ${PUBLIC_DIR}`);
  console.log(`GitHub auth: ${authMode}`);
  if (!config.githubEnabled) {
    console.log('Submitting reports is disabled without GitHub auth. See ReportPage/README.md.');
  }
  console.log('Press Ctrl+C to stop.');
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
