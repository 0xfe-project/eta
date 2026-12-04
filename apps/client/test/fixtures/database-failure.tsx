import type { ConnectionFailure } from "../../src/pages/connection/diagnostics";
import { colorScheme, mount, signal, Storage, Text, View } from "nsh";
import { palette, Palette } from "../../src/components";
import { createLanguagePreference } from "../../src/i18n";
import {
  ConnectionError,
  databaseMessage,
} from "../../src/pages/connection/connection-errors";

/**
 * The connection page's card for a local host that stopped at its database. Storage picks the
 * case: `fixture.kind` (the kind the host named), `fixture.program` (how it said to run it; none
 * for an older host), `fixture.argv` (the same as JSON words), `fixture.detail` (its own words).
 * A retry is counted on screen.
 */
function Fixture() {
  createLanguagePreference();
  const kind = signal<string | undefined>(undefined);
  const program = signal<string | undefined>(undefined);
  const argv = signal<string[] | undefined>(undefined);
  const retried = signal(0);
  const detail = signal("database disk image is malformed");
  void Storage.getItem("fixture.argv").then((value) =>
    argv.set(value ? (JSON.parse(value) as string[]) : undefined),
  );
  void Storage.getItem("fixture.kind").then((value) =>
    kind.set(value ?? "corrupt"),
  );
  void Storage.getItem("fixture.program").then((value) =>
    program.set(value ?? undefined),
  );
  void Storage.getItem("fixture.detail").then((value) => {
    if (value) detail.set(value);
  });
  const c = () => palette(colorScheme());
  const problem: ConnectionFailure = "database";
  return (
    <Palette.Provider value={c}>
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          backgroundColor: c().canvas,
        }}
      >
        <If when={kind()}>
          <ConnectionError
            message={databaseMessage(kind())}
            problem={problem}
            error={detail()}
            program={program()}
            argv={argv()}
            layout="desktop"
            tablet={false}
            lastOnline={null}
            onRetry={() => retried.set(retried() + 1)}
            onChange={() => {}}
          />
        </If>
        <Text>{`retried ${retried()}`}</Text>
      </View>
    </Palette.Provider>
  );
}
mount(() => <Fixture />);
