import { expect, test } from "nsh/test";
import { tokens } from "../src/pages/settings/setting-row";

test("tokens shortens counts with compact Intl.NumberFormat", () => {
  expect(tokens(0)).toBe("0");
  expect(tokens(950)).toBe("950");
  expect(tokens(1_000)).toBe("1k");
  expect(tokens(48_213)).toBe("48.2k");
  expect(tokens(2_400_000)).toBe("2.4m");
  expect(tokens(3_000_000_000)).toBe("3b");
  expect(tokens(-1_500)).toBe("-1.5k");
});
