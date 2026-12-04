import type { WorkerReply } from "../generation.ts";
import process from "node:process";
import { isRecord } from "../types.ts";

// Real fork/IPC endpoint. The loopback rendezvous lets the test release each turn in order;
// it is not a Qoder transport and never invokes the SDK or CLI.
process.on("message", async (message: unknown) => {
  if (
    !isRecord(message) ||
    typeof message.id !== "string" ||
    !isRecord(message.input) ||
    !Array.isArray(message.input.messages)
  )
    throw new Error("Unexpected fixture request");
  const first: unknown = message.input.messages[0];
  if (!isRecord(first) || typeof first.content !== "string")
    throw new Error("Missing fixture content");
  const target: unknown = JSON.parse(first.content);
  if (
    !isRecord(target) ||
    typeof target.port !== "number" ||
    typeof target.label !== "string"
  )
    throw new Error("Unexpected fixture target");
  const { port, label } = target;
  const response = await fetch(`http://127.0.0.1:${port}/${label}`, {
    method: "POST",
    headers: { "worker-pid": String(process.pid) },
  });
  const action = await response.text();
  if (action !== "reply" && action !== "retire")
    throw new Error("Unexpected fixture action");
  if (!process.send) throw new Error("Missing fixture IPC channel");
  process.send({
    id: message.id,
    result: { content: `${label}:${process.pid}`, finish_reason: "stop" },
    ...(action === "retire" ? { retire: true } : {}),
  } satisfies WorkerReply);
});
