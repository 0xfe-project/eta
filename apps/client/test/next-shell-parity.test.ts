import type { AgentView, MemberView } from "@eta/client-contracts";
import { describe, expect, test } from "nsh/test";
import {
  clientUpdateActionLabel,
  clientUpdateNoticeMessage,
} from "../src/shared/client-update-notice";
import {
  filterRegularMembers,
  isCaptainMember,
} from "../src/shared/member-status";

const member = (agentId: string): MemberView => ({
  agentId,
  sessionId: null,
  status: "idle",
  lastSeq: 1,
});

describe("filterRegularMembers (duplicate Captain card regression)", () => {
  const agents: AgentView[] = [
    { id: "captain-1", name: "Captain", systemRole: "captain" } as AgentView,
    { id: "neon", name: "Neon" } as AgentView,
    { id: "gold", name: "Gold" } as AgentView,
  ];

  test("filters out Captain when matched by captainAgentId", () => {
    const members = [member("neon"), member("captain-1"), member("gold")];
    const regular = filterRegularMembers(members, {
      captainAgentId: "captain-1",
    });
    expect(regular.map((m) => m.agentId)).toEqual(["neon", "gold"]);
  });

  test("filters out Captain when matched by agent systemRole", () => {
    const members = [member("captain-1"), member("neon")];
    const regular = filterRegularMembers(members, { agents });
    expect(regular.map((m) => m.agentId)).toEqual(["neon"]);
    expect(isCaptainMember(member("captain-1"), { agents })).toBe(true);
    expect(isCaptainMember(member("neon"), { agents })).toBe(false);
  });

  test("returns empty list when Captain is the sole conversation member", () => {
    const regular = filterRegularMembers([member("captain-1")], {
      captainAgentId: "captain-1",
      agents,
    });
    expect(regular).toEqual([]);
  });
});

describe("shared client update notice helpers", () => {
  test("formats available and ready update messages and labels", () => {
    const offer = {
      kind: "app" as const,
      version: "1.2.3",
      update: { canInstall: true } as never,
    };
    const availableState = {
      failure: () => "",
      ready: () => false,
      downloading: () => false,
      restarting: () => false,
      percentage: () => undefined,
    };
    expect(
      clientUpdateNoticeMessage(offer, "desktop", availableState),
    ).toContain("1.2.3");
    expect(
      clientUpdateActionLabel(offer, "desktop", availableState).length,
    ).toBeGreaterThan(0);

    const readyState = { ...availableState, ready: () => true };
    expect(clientUpdateNoticeMessage(offer, "desktop", readyState)).toContain(
      "1.2.3",
    );
    expect(
      clientUpdateActionLabel(offer, "desktop", readyState).length,
    ).toBeGreaterThan(0);
  });
});
