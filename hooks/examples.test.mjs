/**
 * Tests for the plain-text examples table.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { wrapText, renderExamples, TABLE_WIDTH } from "./examples.mjs";

const examples = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "examples.json"), "utf8"));

test("wrapText breaks between words and keeps every line within the width", () => {
  assert.deepEqual(wrapText("Yes, if someone is available to roll back.", 18), ["Yes, if someone is", "available to roll", "back."]);
});

test("the table ends by saying how to pick and combine a level and a tone", () => {
  const lastLines = renderExamples(examples).split("\n").slice(-2);
  assert.match(lastLines[0], /\/man minimal\|brief\|normal\|teach.*\/man formal\|plain\|casual/);
  assert.match(lastLines[1], /combine/);
});

test("wrapText returns no lines for empty text", () => {
  assert.deepEqual(wrapText("", 10), []);
});

test("every table line is exactly the table width", () => {
  const tableLines = renderExamples(examples).split("\n").filter((line) => /^[│┌├└]/.test(line));
  assert.ok(tableLines.length > 0);
  for (const line of tableLines) assert.equal(line.length, TABLE_WIDTH, line);
});

test("the table shows the question, every level and tone, and every answer's words", () => {
  const table = renderExamples(examples);
  assert.ok(table.includes(examples.question));
  for (const label of ["minimal", "brief", "normal", "teach", "formal", "plain", "casual"]) assert.ok(table.includes(label), label);
  const tableWords = table.replace(/[│┌┬┐├┼┤└┴┘─]/g, " ").split(/\s+/);
  for (const row of Object.values(examples.answers)) {
    for (const answer of Object.values(row)) {
      for (const word of answer.split(/\s+/)) assert.ok(tableWords.includes(word), word);
    }
  }
});
