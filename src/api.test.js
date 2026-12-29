import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, apiRequest } from "./api.js";

test("apiRequest returns null for empty 204 responses without JSON parsing", async () => {
  const result = await apiRequest("/notes/1", {
    method: "DELETE",
    fetchImpl: async () => new Response(null, { status: 204 }),
  });

  assert.equal(result, null);
});

test("apiRequest converts empty 502 proxy errors into clear network ApiError instead of Unexpected end of JSON input", async () => {
  await assert.rejects(
    () =>
      apiRequest("/auth/login", {
        method: "POST",
        body: { email: "sam@gmail.com", password: "Password123!" },
        fetchImpl: async () => new Response("", { status: 502 }),
      }),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 502);
      assert.equal(error.isNetworkError, true);
      assert.equal(error.isAuthError, false);
      assert.match(error.message, /Unable to reach the Nexora backend/i);
      return true;
    },
  );
});

test("apiRequest handles HTML error responses gracefully without JSON syntax errors", async () => {
  await assert.rejects(
    () =>
      apiRequest("/auth/login", {
        method: "POST",
        body: { email: "sam@gmail.com", password: "Password123!" },
        fetchImpl: async () =>
          new Response("<html><body>502 Bad Gateway</body></html>", {
            status: 502,
            headers: { "Content-Type": "text/html" },
          }),
      }),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 502);
      assert.equal(error.isNetworkError, true);
      return true;
    },
  );
});

test("apiRequest distinguishes network errors from 401 authentication errors", async () => {
  await assert.rejects(
    () =>
      apiRequest("/auth/me", {
        fetchImpl: async () => {
          throw new TypeError("fetch failed");
        },
      }),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.isNetworkError, true);
      assert.equal(error.isAuthError, false);
      return true;
    },
  );

  await assert.rejects(
    () =>
      apiRequest("/auth/login", {
        method: "POST",
        body: { email: "sam@gmail.com", password: "wrong" },
        fetchImpl: async () =>
          Response.json({ error: "Email or password is incorrect." }, { status: 401 }),
      }),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 401);
      assert.equal(error.isAuthError, true);
      assert.equal(error.isNetworkError, false);
      assert.equal(error.message, "Email or password is incorrect.");
      return true;
    },
  );
});

test("apiRequest sends credentials and parses valid JSON responses", async () => {
  let capturedInit;
  const payload = await apiRequest("/auth/me", {
    fetchImpl: async (_url, init) => {
      capturedInit = init;
      return Response.json({ user: { id: 1, email: "sam@gmail.com" } });
    },
  });

  assert.equal(capturedInit.credentials, "include");
  assert.deepEqual(payload, { user: { id: 1, email: "sam@gmail.com" } });
});

test("apiRequest rethrows AbortError and rejects non-JSON 200 SPA fallbacks cleanly", async () => {
  await assert.rejects(
    () =>
      apiRequest("/auth/me", {
        fetchImpl: async () => {
          const error = new Error("Aborted");
          error.name = "AbortError";
          throw error;
        },
      }),
    (error) => error.name === "AbortError",
  );

  await assert.rejects(
    () =>
      apiRequest("/auth/me", {
        fetchImpl: async () =>
          new Response("<!doctype html><html></html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          }),
      }),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 200);
      assert.equal(error.isNetworkError, true);
      return true;
    },
  );
});

