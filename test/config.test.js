
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadConfig } = require("../tools/config");

test("defaults when nothing is set", () => {
  assert.deepEqual(loadConfig({}), {
    port: 3000,
    siteDir: "out",
    appEnv: "development",
    dbUrl: null,
    banner: "",
  });
});

test("the environment overrides the defaults", () => {
  assert.deepEqual(
    loadConfig({
      PORT: "8080",
      SITE_DIR: "public",
      APP_ENV: "qa",
      DB_URL: "postgres://localhost/test",
      BANNER: "Hello",
    }),
    {
      port: 8080,
      siteDir: "public",
      appEnv: "qa",
      dbUrl: "postgres://localhost/test",
      banner: "Hello",
    },
  );
});

test("a bad PORT stops the service before it starts", () => {
  assert.throws(
    () => loadConfig({ PORT: "not-a-number" }),
    /PORT must be a whole number/,
  );
});

