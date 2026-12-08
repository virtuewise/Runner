import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseAuthentication } from "../src/server/supabase-authentication.ts";

test("Supabase server authentication derives issuer and JWKS from one trusted project origin", () => {
  const auth = createSupabaseAuthentication({
    supabaseUrl: "https://yqztxlfqkmchhjksbkgh.supabase.co/",
    audience: "authenticated",
  });
  assert.equal(auth.issuer, "https://yqztxlfqkmchhjksbkgh.supabase.co/auth/v1");
  assert.equal(auth.jwksUri, "https://yqztxlfqkmchhjksbkgh.supabase.co/auth/v1/.well-known/jwks.json");
  assert.equal(auth.bearerAuthentication.issuer, auth.issuer);
  assert.equal(auth.bearerAuthentication.audience, "authenticated");
  assert.equal(typeof auth.accessTokenVerifier.verify, "function");
});

test("Supabase server authentication rejects tenant URL overrides and malformed origins", () => {
  for (const supabaseUrl of [
    "not-a-url",
    "http://supabase.example.test",
    "https://user:password@project.supabase.co",
    "https://project.supabase.co/untrusted-path",
    "https://project.supabase.co?tenant=other",
    "https://project.supabase.co#fragment",
  ]) {
    assert.throws(() => createSupabaseAuthentication({
      supabaseUrl,
      audience: "authenticated",
    }));
  }
});

test("Supabase server authentication permits loopback-only HTTP development", () => {
  const auth = createSupabaseAuthentication({
    supabaseUrl: "http://127.0.0.1:54321",
    audience: "authenticated",
  });
  assert.equal(auth.issuer, "http://127.0.0.1:54321/auth/v1");
  assert.equal(auth.jwksUri, "http://127.0.0.1:54321/auth/v1/.well-known/jwks.json");
});

test("Supabase server authentication requires an explicit audience", () => {
  for (const audience of ["", " authenticated", "authenticated ", "x".repeat(129)]) {
    assert.throws(() => createSupabaseAuthentication({
      supabaseUrl: "https://yqztxlfqkmchhjksbkgh.supabase.co",
      audience,
    }), /SUPABASE_AUTH_AUDIENCE/);
  }
});
