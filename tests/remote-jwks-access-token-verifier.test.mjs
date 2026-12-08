import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createBearerAuthenticator } from "../src/api/bearer-authentication.ts";
import { createRemoteJwksAccessTokenVerifier } from "../src/api/remote-jwks-access-token-verifier.ts";

function createRsaKey(modulusLength = 2_048, kid = "runner-key-1") {
  const pair = generateKeyPairSync("rsa", {
    modulusLength,
    publicExponent: 0x10001,
  });
  const exported = pair.publicKey.export({ format: "jwk" });
  return {
    privateKey: pair.privateKey,
    jwk: {
      ...exported,
      kid,
      use: "sig",
      alg: "RS256",
      key_ops: ["verify"],
    },
  };
}

function createJwt(privateKey, claims, headerOverrides = {}) {
  const header = {
    alg: "RS256",
    typ: "JWT",
    kid: "runner-key-1",
    ...headerOverrides,
  };
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString("base64url");
  const encodedClaims = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const signature = sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url");
  return `${signingInput}.${signature}`;
}

function jwksFetch(document, contentType = "application/json") {
  let calls = 0;
  return {
    fetch: async () => {
      calls += 1;
      return new Response(JSON.stringify(document), {
        status: 200,
        headers: { "content-type": contentType },
      });
    },
    calls: () => calls,
  };
}

const validClaims = {
  sub: "runner-42",
  iss: "https://identity.runner.test",
  aud: "runner-api",
  exp: 2_000,
  role: "runner",
};

test("remote JWKS verifier validates RS256 signatures and caches trusted keys", async () => {
  const key = createRsaKey();
  const endpoint = jwksFetch({ keys: [key.jwk] });
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/.well-known/jwks.json",
    fetch: endpoint.fetch,
    now: () => 1_000_000,
  });
  const token = createJwt(key.privateKey, validClaims);

  assert.deepEqual(await verifier.verify(token), validClaims);
  assert.deepEqual(await verifier.verify(token), validClaims);
  assert.equal(endpoint.calls(), 1);
});

test("remote JWKS verifier coalesces concurrent initial key-set fetches", async () => {
  const key = createRsaKey();
  let calls = 0;
  let releaseFetch;
  const gate = new Promise(resolve => { releaseFetch = resolve; });
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    now: () => 1_000_000,
    fetch: async () => {
      calls += 1;
      await gate;
      return new Response(JSON.stringify({ keys: [key.jwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const token = createJwt(key.privateKey, validClaims);
  const first = verifier.verify(token);
  const second = verifier.verify(token);
  releaseFetch();

  assert.deepEqual(await Promise.all([first, second]), [validClaims, validClaims]);
  assert.equal(calls, 1);
});

test("remote JWKS verifier fails closed on tampering and unsupported JWT algorithms", async () => {
  const key = createRsaKey();
  const endpoint = jwksFetch({ keys: [key.jwk] });
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    fetch: endpoint.fetch,
    now: () => 1_000_000,
  });
  const validToken = createJwt(key.privateKey, validClaims);
  const [header, , signature] = validToken.split(".");
  const changedClaims = Buffer.from(JSON.stringify({ ...validClaims, sub: "attacker" })).toString("base64url");
  assert.equal(await verifier.verify(`${header}.${changedClaims}.${signature}`), null);

  const unsupported = createJwt(key.privateKey, validClaims, { alg: "HS256" });
  assert.equal(await verifier.verify(unsupported), null);
  assert.equal(endpoint.calls(), 1);
});

test("remote JWKS verifier refreshes for key rotation and throttles unknown key IDs", async () => {
  const first = createRsaKey(2_048, "runner-key-1");
  const second = createRsaKey(2_048, "runner-key-2");
  let currentKeys = [first.jwk];
  let calls = 0;
  let now = 10_000;
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    now: () => now,
    fetch: async () => {
      calls += 1;
      return new Response(JSON.stringify({ keys: currentKeys }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  assert.deepEqual(await verifier.verify(createJwt(first.privateKey, validClaims)), validClaims);
  currentKeys = [second.jwk];
  assert.equal(await verifier.verify(createJwt(second.privateKey, validClaims, { kid: "runner-key-2" })), null);
  assert.equal(calls, 1);

  now += 5_001;
  assert.deepEqual(
    await verifier.verify(createJwt(second.privateKey, validClaims, { kid: "runner-key-2" })),
    validClaims,
  );
  assert.equal(calls, 2);
});

test("remote JWKS verifier integrates with shared issuer, audience and role validation", async () => {
  const key = createRsaKey();
  const endpoint = jwksFetch({ keys: [key.jwk] });
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    fetch: endpoint.fetch,
    now: () => 1_000_000,
  });
  const authenticate = createBearerAuthenticator(verifier, {
    issuer: "https://identity.runner.test",
    audience: "runner-api",
    nowSeconds: () => 1_000,
  });
  const token = createJwt(key.privateKey, { ...validClaims, app_metadata: { runner_role: "runner" } });
  const request = new Request("https://api.runner.test/v1/runner/offers", {
    headers: { authorization: `Bearer ${token}` },
  });

  assert.deepEqual(await authenticate(request), {
    actorId: "runner-42",
    role: "runner",
  });
});

test("remote JWKS verifier rejects insecure remote endpoints and weak RSA keys", async () => {
  assert.throws(() => createRemoteJwksAccessTokenVerifier({
    jwksUri: "http://identity.runner.test/keys",
  }), /HTTPS/);

  const weakKey = createRsaKey(1_024);
  const endpoint = jwksFetch({ keys: [weakKey.jwk] });
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "http://127.0.0.1/keys",
    fetch: endpoint.fetch,
    now: () => 1_000_000,
  });
  await assert.rejects(verifier.verify(createJwt(weakKey.privateKey, validClaims)), /2048 and 8192 bits/);
});

test("remote JWKS verifier enforces response content type and size limits", async () => {
  const wrongType = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    fetch: async () => new Response("{}", {
      status: 200,
      headers: { "content-type": "text/plain" },
    }),
  });
  await assert.rejects(wrongType.verify(createJwt(createRsaKey().privateKey, validClaims)), /content type/);

  const oversized = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    maxResponseBytes: 1_024,
    fetch: async () => new Response(JSON.stringify({ keys: ["x".repeat(2_000)] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  });
  await assert.rejects(oversized.verify(createJwt(createRsaKey().privateKey, validClaims)), /size limit/);
});


test("Supabase operational roles come from signed app_metadata, not the PostgreSQL role", async () => {
  const key = createRsaKey();
  const endpoint = jwksFetch({ keys: [key.jwk] });
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    fetch: endpoint.fetch,
    now: () => 1_000_000,
  });
  const authenticate = createBearerAuthenticator(verifier, {
    issuer: "https://identity.runner.test",
    audience: "runner-api",
    nowSeconds: () => 1_000,
  });
  const supabaseClaims = { ...validClaims, role: "authenticated", app_metadata: { runner_role: "runner" } };
  const acceptedToken = createJwt(key.privateKey, supabaseClaims);
  const accepted = await authenticate(new Request("https://api.runner.test/v1/runner/offers", {
    headers: { authorization: "Bearer " + acceptedToken },
  }));
  assert.deepEqual(accepted, { actorId: "runner-42", role: "runner" });

  const untrustedClaims = { ...validClaims, role: "authenticated", user_metadata: { runner_role: "dispatcher" } };
  const untrustedToken = createJwt(key.privateKey, untrustedClaims);
  const rejected = await authenticate(new Request("https://api.runner.test/v1/runner/offers", {
    headers: { authorization: "Bearer " + untrustedToken },
  }));
  assert.equal(rejected, null);
});


test("remote JWKS verifier validates Supabase ES256 P-256 signing keys", async () => {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const exported = pair.publicKey.export({ format: "jwk" });
  const jwk = { ...exported, kid: "supabase-es256", use: "sig", alg: "ES256", key_ops: ["verify"] };
  const endpoint = jwksFetch({ keys: [jwk] });
  const verifier = createRemoteJwksAccessTokenVerifier({
    jwksUri: "https://identity.runner.test/keys",
    fetch: endpoint.fetch,
    now: () => 1_000_000,
  });
  const header = Buffer.from(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "supabase-es256" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ ...validClaims, role: "authenticated", app_metadata: { runner_role: "runner" } })).toString("base64url");
  const input = header + "." + payload;
  const signature = sign("sha256", Buffer.from(input), { key: pair.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  const claims = await verifier.verify(input + "." + signature);
  assert.equal(claims.sub, "runner-42");
  assert.equal(endpoint.calls(), 1);
});


test("Supabase bearer authentication rejects top-level operational role claims", async () => {
  const authenticate = createBearerAuthenticator({ verify: async () => ({
    sub: "runner-42", iss: "https://identity.runner.test", aud: "runner-api", exp: 2_000, role: "runner",
  }) }, { issuer: "https://identity.runner.test", audience: "runner-api", nowSeconds: () => 1_000 });
  const result = await authenticate(new Request("https://api.runner.test/v1/runner/offers", {
    headers: { authorization: "Bearer " + "x".repeat(24) },
  }));
  assert.equal(result, null);
});
