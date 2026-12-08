"use strict";

const http = require("node:http");

const port = Number(process.env.PORT || 8787);

const readBody = (req) =>
  new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => resolve(data));
  });

const respondJson = (res, status, payload) => {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
};

const buildSimulation = (idea) => {
  const summary = idea?.summary || idea?.title || "Concept";
  return {
    summary: `Stub simulation completed for "${summary}".`,
    findings: [
      "Core mechanism appears plausible at small scale.",
      "Supply chain risks require vendor validation.",
      "Prototype validation plan recommended.",
    ],
    confidence: 68,
    success: false,
    recommendedPath: "Build a low-fidelity prototype and validate the core mechanism.",
    attempts: [
      {
        label: "Mechanism path",
        hypothesis: "The core mechanism can be demonstrated with off-the-shelf parts.",
        approach: "Assemble a benchtop prototype and run controlled tests.",
        viability: 64,
        blockers: ["Component tolerances unknown."],
        nextSteps: ["Source components", "Run stress test"],
      },
      {
        label: "Materials path",
        hypothesis: "Alternative materials reduce cost and improve durability.",
        approach: "Test two material variants under load conditions.",
        viability: 71,
        blockers: ["Material availability uncertain."],
        nextSteps: ["Request supplier samples", "Measure deformation"],
      },
    ],
  };
};

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && (req.url === "/health" || req.url === "/status")) {
    return respondJson(res, 200, {
      ok: true,
      name: "FeasibilityAI Simulation Stub",
      version: "0.1.0",
      time: new Date().toISOString(),
    });
  }

  if (req.method === "POST" && req.url === "/simulate") {
    const raw = await readBody(req);
    try {
      const payload = JSON.parse(raw || "{}");
      const simulation = buildSimulation(payload.idea || {});
      return respondJson(res, 200, simulation);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid JSON";
      return respondJson(res, 400, { error: message });
    }
  }

  return respondJson(res, 404, { error: "Not found" });
});

server.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`Simulation stub listening on http://127.0.0.1:${port}`);
});
