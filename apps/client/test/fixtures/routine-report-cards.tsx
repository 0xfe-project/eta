import type { RunView } from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { Label, Screen } from "../../src/components";
import { EarlierReportCard } from "../../src/pages/routines/history";

const failed = (id: string): RunView => ({
  id,
  routineId: "digest",
  startedBy: "schedule",
  status: "failed",
  startedAt: 1_700_000_000_000,
  finishedAt: 1_700_000_001_000,
  title: null,
  sessionId: null,
  report: null,
  error: "The model did not answer.",
  seenAt: null,
  feedback: [],
});

function Fixture() {
  const retries = signal(0);
  const opened = signal(0);
  return (
    <View style={{ flex: 1, padding: 16, gap: 16 }}>
      <EarlierReportCard
        run={failed("wide")}
        canRetry
        onOpen={() => opened.update((count) => count + 1)}
        onRetry={() => retries.update((count) => count + 1)}
      />
      <EarlierReportCard
        run={failed("compact")}
        canRetry
        compact
        onOpen={() => opened.update((count) => count + 1)}
        onRetry={() => retries.update((count) => count + 1)}
      />
      <View testID="retries" accessibilityLabel={`Retries: ${retries()}`}>
        <Label>{`Retries: ${retries()}`}</Label>
      </View>
      <View testID="opened" accessibilityLabel={`Opened: ${opened()}`}>
        <Label>{`Opened: ${opened()}`}</Label>
      </View>
    </View>
  );
}

mount(() => (
  <Screen.Provider value={() => "desktop"}>
    <Fixture />
  </Screen.Provider>
));
