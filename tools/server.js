#!/usr/bin/env node
// tools/server.js — serves the built pages over HTTP.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadConfig } = require('./config');
const { visitCounter } = require('./db');
const { version } = require('../package.json');

function log(fields) {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...fields }));
}

function createServer(config, counter) {
  return http.createServer((req, res) => {
    const started = Date.now();
    res.on('finish', () => log({
      method: req.method, path: req.url, status: res.statusCode,
      ms: Date.now() - started,
    }));

    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', version, env: config.appEnv }));
      return;
    }

    if (pathname === '/visits') {
      if (!counter) return sendJson(res, 503, { error: 'no database configured' });

      counter.hit().then(
        (visits) => sendJson(res, 200, { visits, served_by: os.hostname() }),
        (err) => {
          log({ msg: 'database error', error: err.message });
          sendJson(res, 500, { error: 'database unavailable' });
        }
      );
      return;
    }

    if (pathname === '/') {
      fs.readdir(config.siteDir, (err, names) => {
        const pages = (names || []).filter((n) => n.endsWith('.html'));
        const links = pages.map((p) => `<p><a href="/${p}">${p}</a></p>`);
        sendHtml(res, links.join('\n'));
      });
      return;
    }

    const name = path.basename(pathname);
    fs.readFile(path.join(config.siteDir, name), (err, body) => {
      if (err || !name.endsWith('.html')) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found\n');
        return;
      }
      sendHtml(res, body);
    });
  });
}

function sendHtml(res, body) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function start(config, counter) {
  const server = createServer(config, counter);
  server.listen(config.port, () => log({
    msg: 'listening', port: server.address().port, env: config.appEnv,
    startup_ms: Math.round(process.uptime() * 1000),
  }));
  return server;
}

function shutdown(server, signal, counter) {
  log({ msg: 'shutting down', signal });
  server.close(() => {
    log({ msg: 'stopped' });
    if (counter) counter.end();
  });
}

function main(options = {}) {
  const {
    createPool = (connectionString) => {
      const { Pool } = require('pg');
      return new Pool({ connectionString });
    },
    registerSignal = process.on.bind(process),
    logError = console.error,
    exit = process.exit,
  } = options;

  let config;
  if (options.config) {
    config = options.config;
  } else {
    try {
      config = loadConfig();
    } catch (err) {
      logError(err.message);
      exit(1);
      return Promise.resolve(null);
    }
  }

  let counter = null;
  if (config.dbUrl) {
    counter = visitCounter(createPool(config.dbUrl));
  }

  return Promise.resolve(counter && counter.init()).then(() => {
    const server = start(config, counter);
    registerSignal('SIGTERM', () => shutdown(server, 'SIGTERM', counter));
    registerSignal('SIGINT', () => shutdown(server, 'SIGINT', counter));
    return server;
  }, (err) => {
    const why = err.errors ? err.errors.map((e) => e.message).join(', ') : err.message;
    logError(`cannot reach the database: ${why}`);
    exit(1);
    return null;
  });
}

module.exports = { createServer, start, shutdown, main };

if (require.main === module) {
  main().catch((err) => {
    console.error('Server startup failed:', err);
    process.exitCode = 1;
  });
}
