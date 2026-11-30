import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countryCodeFor,
  formatCountry,
  LANGUAGES,
  localeFor,
  translate,
  translateMatchReason,
  translateMessage,
  TRANSLATION_KEYS,
} from "./i18n.ts";

test("every supported language has a usable translation for every interface key", () => {
  assert.deepEqual(LANGUAGES.map(({ code }) => code), ["en", "uz", "ko", "ru"]);
  assert.ok(TRANSLATION_KEYS.length >= 300, "the interface translation catalog should stay comprehensive");

  for (const { code } of LANGUAGES) {
    for (const key of TRANSLATION_KEYS) {
      assert.equal(typeof translate(code, key), "string", `${code}:${key} should resolve to text`);
      assert.ok(translate(code, key).trim().length > 0, `${code}:${key} should not be blank`);
    }
  }
});

test("language helpers localize country names and item match explanations", () => {
  assert.equal(localeFor("uz"), "uz-UZ");
  assert.equal(countryCodeFor("Uzbekistan"), "UZ");
  assert.equal(formatCountry("uz", "All countries"), "Barcha mamlakatlar");
  assert.ok(formatCountry("ko", "South Korea").length > 0);
  assert.equal(translateMatchReason("uz", "Same campus"), "Bir xil kampus");
  assert.ok(translateMatchReason("uz", "Shared details: blue handle").includes("blue handle"));
  assert.equal(translate("uz", "matchesForLost").replace("{title}", "hamyon"), "Yo‘qolgan “hamyon” buyumi uchun mosliklar");
});

test("known system messages are translated and unknown content stays intact", () => {
  assert.equal(translateMessage("uz", "Please enter your email."), "Elektron pochtangizni kiriting.");
  assert.equal(translateMessage("uz", "A user supplied message"), "A user supplied message");
  assert.equal(translateMatchReason("uz", "User entered detail"), "User entered detail");
});
