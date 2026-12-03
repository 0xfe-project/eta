import { expect, test } from "nsh/test";
import { tokens } from "../src/pages/settings/setting-row";

test("tokens formats counts cleanly with native compact Intl.NumberFormat", () => {
  expect(tokens(48_213)).toMatch(/^48(\.2)?k$/);
});

test("tokens falls back cleanly when Intl.NumberFormat throws RangeError on compact notation", () => {
  const Original = Intl.NumberFormat;
  const Fake = function NumberFormat(
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions,
  ) {
    if (options?.notation === "compact") {
      throw new RangeError(
        'notation "compact" is not supported by this runtime',
      );
    }
    return new Original(locales, options);
  } as unknown as typeof Intl.NumberFormat;

  Intl.NumberFormat = Fake;
  try {
    expect(tokens(0)).toBe("0");
    expect(tokens(950)).toBe("950");
    expect(tokens(1_000)).toBe("1k");
    expect(tokens(48_213)).toBe("48.2k");
    expect(tokens(2_400_000)).toBe("2.4m");
    expect(tokens(3_000_000_000)).toBe("3b");
    expect(tokens(-1_500)).toBe("-1.5k");
  } finally {
    Intl.NumberFormat = Original;
  }
});
