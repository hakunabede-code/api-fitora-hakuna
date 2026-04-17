/**
 * Example PM2 deployment: cluster mode for multi-core hosts.
 * Usage: pm2 start pm2.ecosystem.config.cjs
 * Tune `instances` (or use `max` for all CPUs). See docs/OPERATIONS-AND-PERFORMANCE.md.
 */
/* global module, __dirname, process */
module.exports = {
  apps: [
    {
      name: 'api-monash',
      cwd: __dirname,
      script: 'dist/server.js',
      instances: process.env.PM2_INSTANCES || 2,
      exec_mode: 'cluster',
      env: {
        NODE_ENV: 'production',
      },
      max_memory_restart: '512M',
      wait_ready: false,
      kill_timeout: 10_000,
    },
  ],
}
