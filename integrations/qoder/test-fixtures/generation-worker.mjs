import process from "node:process";

// Real fork/IPC endpoint. The loopback rendezvous lets the test release each turn in order;
// it is not a Qoder transport and never invokes the SDK or CLI.
process.on("message", async ({ id, input }) => {
  const { port, label } = JSON.parse(input.messages[0].content);
  const response = await fetch(`http://127.0.0.1:${port}/${label}`, {
    method: "POST",
    headers: { "worker-pid": String(process.pid) },
  });
  const action = await response.text();
  if (action !== "reply" && action !== "retire")
    throw new Error("Unexpected fixture action");
  const result = { content: `${label}:${process.pid}`, finish_reason: "stop" };
  process.send({
    id,
    result,
    ...(action === "retire" ? { retire: true } : {}),
  });
});
