/**
 * Tests for the eval checks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkReply, checkDraft, checkLengthOrder, proseWords } from "./checks.mjs";

test("a plain human reply passes", () => {
  assert.deepEqual(checkReply("It timed out. I'm rerunning it now.\n\nShould be done in an hour."), []);
});

test("an em-dash is flagged", () => {
  assert.deepEqual(checkReply("It timed out — rerunning."), ["contains an em-dash"]);
});

test("an opener that announces the answer is flagged", () => {
  assert.deepEqual(checkReply("Short answer: yes."), ["opens by announcing the answer"]);
});

test("a filler word is flagged", () => {
  assert.deepEqual(checkReply("We can leverage the cache."), ['uses filler word "leverage"']);
});

test("two paragraphs opening with bold labels are flagged, one is not", () => {
  assert.deepEqual(checkReply("**Cause:** timeout.\n\n**Fix:** rerun."), ["2 paragraphs or items open with a bold label"]);
  assert.deepEqual(checkReply("**Careful:** this deletes data.\n\nRun it on staging first."), []);
});

test("headers are flagged except at the teach level", () => {
  assert.deepEqual(checkReply("## Cause\n\nTimeout."), ["uses headers"]);
  assert.deepEqual(checkReply("## Cause\n\nTimeout.", { setting: "teach" }), []);
});

test("headers inside code blocks are ignored", () => {
  assert.deepEqual(checkReply("Run this:\n\n```sh\n# comment\nls\n```"), []);
});

test("a draft with a lower-case sentence start is flagged", () => {
  assert.deepEqual(checkDraft("Heads up. staging is down Thursday."), ['sentence starts lower-case: "staging"']);
});

test("a draft with a lower-case i is flagged", () => {
  assert.deepEqual(checkDraft("Heads up, i moved the window."), ['lower-case "i"']);
});

test("a correct draft with a link passes", () => {
  assert.deepEqual(checkDraft("Heads up, staging is down Thursday.\n\nDetails here:\nhttps://example.com/maintenance/42"), []);
});

test("length must rise from minimal to brief to normal to teach", () => {
  assert.equal(checkLengthOrder({ minimal: "a", brief: "a b", normal: "a b c", teach: "a b c d" }), null);
  assert.equal(checkLengthOrder({ minimal: "a", brief: "a b c", normal: "a b", teach: "a b c d" }), "length not rising with detail (minimal 1, brief 3, normal 2, teach 4)");
});

test("a minimal reply no shorter than brief fails the length order", () => {
  assert.equal(checkLengthOrder({ minimal: "a b", brief: "a b", normal: "a b c", teach: "a b c d" }), "length not rising with detail (minimal 2, brief 2, normal 3, teach 4)");
});

test("a minimal reply over 15 words of prose is flagged", () => {
  const reply = Array.from({ length: 16 }, () => "word").join(" ");
  assert.deepEqual(checkReply(reply, { setting: "minimal" }), ["16 words of prose, over 15 for minimal"]);
});

test("bold labels on list items count too", () => {
  assert.deepEqual(checkReply("Two causes:\n\n1. **Registry.** A mirror.\n2. **Cache.** A bad entry."), ["2 paragraphs or items open with a bold label"]);
});

test("prose word count leaves code blocks out", () => {
  assert.equal(proseWords("Run this:\n\n```sh\nnpm cache clean --force\n```\n\nThen retry."), 4);
});

test("a brief reply over 40 words of prose is flagged, a long one at teach is not", () => {
  const long = Array.from({ length: 50 }, () => "word").join(" ");
  assert.deepEqual(checkReply(long, { setting: "brief" }), ["50 words of prose, over 40 for brief"]);
  assert.deepEqual(checkReply(long, { setting: "teach" }), []);
});

test("a normal reply over 220 words of prose is flagged", () => {
  const long = Array.from({ length: 230 }, () => "word").join(" ");
  assert.deepEqual(checkReply(long, { setting: "normal" }), ["230 words of prose, over 220 for normal"]);
});

test("a code block is flagged at brief and allowed at normal", () => {
  const reply = "Clear the cache:\n\n```sh\nnpm cache clean --force\n```";
  assert.deepEqual(checkReply(reply, { setting: "brief" }), ["uses a code block at brief"]);
  assert.deepEqual(checkReply(reply, { setting: "normal" }), []);
});

test("drafts are exempt from the length caps, since a draft always carries its own context", () => {
  const long = Array.from({ length: 60 }, () => "Word.").join(" ");
  assert.deepEqual(checkReply(long, { setting: "brief", isDraft: true }), []);
});
