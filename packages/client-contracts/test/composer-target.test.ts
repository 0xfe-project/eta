import { describe, expect, it } from "vitest";
import { markdownSource } from "../src/composer-markdown";
import { mentionAt } from "../src/composer-menu";
import {
  composerTarget,
  mentionedMembers,
  mentionLabel,
} from "../src/composer-target";
import { routeUserMessage } from "../src/routing";

const ada = { id: "a", name: "Ada" };
const bob = { id: "b", name: "Bob" };
const members = [ada, bob, { id: "c", name: "Chen" }];

function shown(text: string, group = members) {
  const mentions = group.map((member) => ({
    id: member.id,
    label: mentionLabel(member, group),
  }));
  return markdownSource({ text, mentions }).stands.map(
    (node) => node.attrs?.id,
  );
}

describe("group mentions", () => {
  it.each([
    "请看：@Bob hello",
    "@Bob：hello",
    "@Bob.",
    "请看；@Bob；好",
    "see.@Bob",
    "（@Bob）",
  ])("shows and routes %s to Bob over a previous recipient", (text) => {
    expect(mentionAt(text.slice(0, text.indexOf("@") + 2))?.query).toBe("B");
    expect(shown(text)).toEqual(["b"]);
    const target = composerTarget({
      text,
      members,
      steward: ada,
      sticky: ["c"],
    });
    expect(target.ids).toEqual(["b"]);
    expect(target.sticky).toEqual(["b"]);
    expect(
      routeUserMessage({
        members: members.map((member) => member.id),
        steward: ada.id,
        mentions: target.mentions,
      }),
    ).toEqual({ named: ["b"], targets: ["b"] });
  });

  it("leaves partial names and email addresses alone", () => {
    const text = "@Bobby hello x@Bob @Bob_2";
    expect(shown(text)).toEqual([]);
    expect(mentionedMembers(text, members)).toEqual([]);
    expect(
      composerTarget({ text, members, steward: ada, sticky: ["c"] }).mentions,
    ).toEqual(["c"]);
  });

  it("matches the longest complete label before deduplicating in written order", () => {
    const group = [
      ...members,
      { id: "d", name: "Bob.Jr" },
      { id: "e", name: "Bob Lee (QA)+" },
    ];
    const text = "@Bob.Jr；@Chen：@Bob Lee (QA)+. @Chen";
    expect(shown(text, group)).toEqual(["d", "c", "e", "c"]);
    expect(mentionedMembers(text, group)).toEqual(["d", "c", "e"]);
  });

  it("requires the disambiguated label when names coincide", () => {
    const group = [...members, { id: "other-123", name: "Bob" }];
    const text = "@Bob @Bob·other-；@Bob·b";
    expect(shown(text, group)).toEqual(["other-123", "b"]);
    expect(mentionedMembers(text, group)).toEqual(["other-123", "b"]);
  });

  it.each(["everyone", "所有人"])("expands @%s in place", (alias) => {
    const target = composerTarget({
      text: `@Chen；@${alias}.`,
      members,
      steward: ada,
      sticky: ["b"],
    });
    expect(target.mentions).toEqual(["c", "a", "b"]);
    expect(target.sticky).toBe("everyone");
  });
});
