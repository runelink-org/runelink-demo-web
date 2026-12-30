import assert from "node:assert/strict";
import { it } from "@effect/vitest";
import { describeCapabilityIssue } from "@runelink/sdk";
import { connectionWarningText } from "../src/lib/connection-warning.ts";

it("copies a warning's capabilities by what is wrong with them", () => {
  const text = connectionWarningText(
    {
      label: "Connected (Limited)",
      summary: "is connected to example.com with limited capabilities",
      color: "",
      details: [
        describeCapabilityIssue("presence.typing", ["2026.12.20"], []),
        describeCapabilityIssue("users.read", ["2026.12.25"], ["2026.12.30"]),
        // Neither side is older
        describeCapabilityIssue(
          "messages.create",
          ["2026.12.18", "2026.12.28"],
          ["2026.12.20"]
        ),
        describeCapabilityIssue("threads.create", ["2026.12.19"], null),
        describeCapabilityIssue(
          "users.update",
          ["2026.12.23", "2026.12.24"],
          ["2026.12.29", "2026.12.30"]
        ),
      ],
    },
    "app.example.com"
  );
  assert.equal(
    text,
    `RuneLink web client (app.example.com) is connected to example.com with limited capabilities.

Client needs updating:
- users.read: client offers 2026.12.25; host supports 2026.12.30
- users.update: client offers 2026.12.23, 2026.12.24; host supports 2026.12.29, 2026.12.30

Missing on the host:
- presence.typing: client offers 2026.12.20; host supports none

Incompatible versions:
- messages.create: client offers 2026.12.18, 2026.12.28; host supports 2026.12.20

Host versions unknown:
- threads.create: client offers 2026.12.19; host supports unknown`
  );
});
