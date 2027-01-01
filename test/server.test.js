// test/server.test.js — starts the real server and talks HTTP to it.
const { spawn } = require("child_process");
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { once } = require("events");
const { start, shutdown } = require("../tools/server");

let server, base;

before(async () => {
  const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), "site-"));
  fs.writeFileSync(path.join(siteDir, "hello.html"), "<h1>Hello</h1>");
  // port 0: the operating system picks any free port
  server = start({ port: 0, siteDir, appEnv: "test" });
  await once(server, "listening");
  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  shutdown(server, "test");
  await once(server, "close");
});

test("/health reports ok and the environment", async () => {
  const res = await fetch(`${base}/health`);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.status, "ok");
  assert.strictEqual(body.env, "test");
});

test("a built page is served as HTML", async () => {
  const res = await fetch(`${base}/hello.html`);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.match(await res.text(), /<h1>Hello<\/h1>/);
});

test("the home page links to every page", async () => {
  const res = await fetch(`${base}/`);
  assert.match(await res.text(), /<a href="\/hello.html">/);
});

test("a missing page is a 404", async () => {
  const res = await fetch(`${base}/nope.html`);
  assert.strictEqual(res.status, 404);
});

test("only .html files are served", async () => {
  const res = await fetch(`${base}/package.json`);
  assert.strictEqual(res.status, 404);
});

test("/visits without a database is a 503", async () => {
  const res = await fetch(`${base}/visits`);
  assert.strictEqual(res.status, 503);
});

test("/visits returns the count from the counter", async () => {
  const counter = { hit: async () => 5 };
  const s = start({ port: 0, siteDir: os.tmpdir(), appEnv: "test" }, counter);
  await once(s, "listening");
  const res = await fetch(`http://localhost:${s.address().port}/visits`);
  const body = await res.json();
  assert.strictEqual(body.visits, 5);
  assert.strictEqual(body.served_by, os.hostname());
  shutdown(s, "test");
  await once(s, "close");
});

test("a database error is a 500, not a crash", async () => {
  const counter = {
    hit: async () => {
      throw new Error("gone");
    },
  };
  const s = start({ port: 0, siteDir: os.tmpdir(), appEnv: "test" }, counter);
  await once(s, "listening");
  const res = await fetch(`http://localhost:${s.address().port}/visits`);
  assert.strictEqual(res.status, 500);
  shutdown(s, "test");
  await once(s, "close");
});

test("the banner is shown on the home page, as text", async () => {
  const s = start({
    port: 0,
    siteDir: os.tmpdir(),
    appEnv: "test",
    banner: "Tests & <b>trials</b>",
  });

  await once(s, "listening");

  const res = await fetch(`http://localhost:${s.address().port}/`);
  assert.match(await res.text(), /Tests &amp; &lt;b>trials/);

  shutdown(s, "test");
  await once(s, "close");
});
test("server starts successfully as a standalone process", async () => {
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "../tools/server.js")],
    {
      env: {
        ...process.env,
        PORT: "0",
        APP_ENV: "test",
        DB_URL: "",
        SITE_DIR: os.tmpdir(),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";

  child.stdout.on("data", (data) => {
    output += data.toString();
  });

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Server did not start")),
      5000,
    );

    child.stdout.on("data", () => {
      if (output.includes('"msg":"listening"')) {
        clearTimeout(timeout);
        resolve();
      }
    });

    child.once("error", reject);
    child.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server exited with code ${code}: ${output}`));
    });
  });

  child.kill("SIGTERM");
  await once(child, "exit");
  assert.match(output, /"msg":"listening"/);
  assert.match(output, /"msg":"shutting down"/);
});
test("invalid configuration exits with an error", async () => {
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "../tools/server.js")],
    {
      env: { ...process.env, PORT: "invalid", DB_URL: "" },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );

  let error = "";
  child.stderr.on("data", (data) => {
    error += data.toString();
  });

  const [code] = await once(child, "exit");

  assert.strictEqual(code, 1);
  assert.match(error, /PORT must be a whole number/);
});

test("database startup failure exits with an error", async () => {
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "../tools/server.js")],
    {
      env: {
        ...process.env,
        PORT: "0",
        DB_URL: "postgres://invalid:invalid@127.0.0.1:1/test",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let error = "";
  child.stderr.on("data", (data) => {
    error += data.toString();
  });

  const [code] = await once(child, "exit");

  assert.strictEqual(code, 1);
  assert.match(error, /cannot reach the database/);
});
test("database pool errors are logged", async () => {
  const child = spawn(
    process.execPath,
    [path.join(__dirname, "../tools/server.js")],
    {
      env: {
        ...process.env,
        PORT: "0",
        APP_ENV: "test",
        DB_URL: "postgres://invalid:invalid@127.0.0.1:1/test",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";

  child.stdout.on("data", (data) => {
    output += data.toString();
  });

  child.stderr.on("data", (data) => {
    output += data.toString();
  });

  await once(child, "exit");

  assert.match(output, /cannot reach the database/);
});
