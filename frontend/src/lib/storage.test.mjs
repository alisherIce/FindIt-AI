import assert from "node:assert/strict";
import { test } from "node:test";
import { readLocalValue, removeLocalValue, writeLocalValue } from "./storage.ts";

test("local storage helpers read, write and remove values", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
    },
  });

  try {
    assert.equal(writeLocalValue("language", "uz"), true);
    assert.equal(readLocalValue("language"), "uz");
    assert.equal(removeLocalValue("language"), true);
    assert.equal(readLocalValue("language"), null);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
});

test("storage access failures do not interrupt the current session", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() { throw new Error("Storage access is blocked"); },
  });

  try {
    assert.equal(readLocalValue("language"), null);
    assert.equal(writeLocalValue("language", "uz"), false);
    assert.equal(removeLocalValue("language"), false);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
});

test("storage quota and method errors fall back without throwing", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem() { throw new Error("Storage read failed"); },
      setItem() { throw new Error("Storage quota exceeded"); },
      removeItem() { throw new Error("Storage removal failed"); },
    },
  });

  try {
    assert.equal(readLocalValue("language"), null);
    assert.equal(writeLocalValue("language", "uz"), false);
    assert.equal(removeLocalValue("language"), false);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
});
