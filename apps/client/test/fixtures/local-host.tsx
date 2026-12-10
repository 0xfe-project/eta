import { mount, signal, Text } from "nsh";
import { startLocalHost } from "../../src/pages/connection/local-host";

const result = signal("starting");
mount(() => <Text>{result()}</Text>);
void startLocalHost().then(
  (address) => result.set(address.origin),
  (error: Error) => result.set(error.message),
);
