import { expect, test } from "nsh/test";
import { shortenHomePath } from "../src/shared/path-format";

test("shortenHomePath shortens Linux /home/<user> prefixes to ~", () => {
  expect(shortenHomePath("/home/akrc/Developer/eta")).toBe("~/Developer/eta");
  expect(shortenHomePath("/home/akrc")).toBe("~");
  expect(shortenHomePath("/home/akrc/")).toBe("~/");
});

test("shortenHomePath shortens macOS /Users/<user> prefixes to ~", () => {
  expect(shortenHomePath("/Users/alice/repo")).toBe("~/repo");
  expect(shortenHomePath("/Users/alice")).toBe("~");
  expect(shortenHomePath("/Users/alice/My Projects/eta")).toBe(
    "~/My Projects/eta",
  );
});

test("shortenHomePath shortens Windows <Drive>:\\Users\\<user> prefixes to ~", () => {
  expect(shortenHomePath("C:\\Users\\alice\\repo")).toBe("~\\repo");
  expect(shortenHomePath("C:\\Users\\alice")).toBe("~");
  expect(shortenHomePath("C:\\Users\\alice\\")).toBe("~\\");
  expect(shortenHomePath("c:\\users\\alice\\dev\\eta")).toBe("~\\dev\\eta");
  expect(shortenHomePath("D:\\Users\\bob\\work")).toBe("~\\work");
  expect(shortenHomePath("C:/Users/alice/repo")).toBe("~/repo");
});

test("shortenHomePath preserves already shortened and non-home paths", () => {
  expect(shortenHomePath("~")).toBe("~");
  expect(shortenHomePath("~/Developer/eta")).toBe("~/Developer/eta");
  expect(shortenHomePath("~\\repo")).toBe("~\\repo");

  expect(shortenHomePath("/var/www/app")).toBe("/var/www/app");
  expect(shortenHomePath("/opt/eta")).toBe("/opt/eta");
  expect(shortenHomePath("/")).toBe("/");
  expect(shortenHomePath("/home")).toBe("/home");
  expect(shortenHomePath("/home/")).toBe("/home/");
  expect(shortenHomePath("/homepage/foo")).toBe("/homepage/foo");
  expect(shortenHomePath("/Users")).toBe("/Users");
  expect(shortenHomePath("/Users/")).toBe("/Users/");
  expect(shortenHomePath("/Users2/alice/repo")).toBe("/Users2/alice/repo");
  expect(shortenHomePath("C:\\Users")).toBe("C:\\Users");
  expect(shortenHomePath("C:\\Users\\")).toBe("C:\\Users\\");
  expect(shortenHomePath("C:\\Projects\\eta")).toBe("C:\\Projects\\eta");
  expect(shortenHomePath("relative/path")).toBe("relative/path");
  expect(shortenHomePath("")).toBe("");
});
