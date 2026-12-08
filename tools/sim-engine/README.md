# FeasibilityAI Simulation Engine (External)

This is a standalone HTTP simulation engine that FeasibilityAI can call when the
Simulation engine is set to "External engine (HTTP)".

## Run locally

```bash
export OPENAI_API_KEY=sk-your-key
export OPENAI_MODEL=gpt-4o-mini
export SIM_PORT=8788
node tools/sim-engine/server.js
```

## Configure the app

In FeasibilityAI Settings:
- Simulation engine: External engine (HTTP)
- Simulation engine base URL: `http://127.0.0.1:8788`
- Simulation engine API key: (optional)

## Endpoints

GET `/health` or `/status`
- Returns engine status.

POST `/simulate`
- Accepts a JSON body with `idea` and `options`.

Example request:
```json
{
  "idea": {
    "title": "Electromagnetic propulsion",
    "summary": "Compact propulsion using magnetic fields",
    "constraints": ["lightweight", "low power"],
    "assumptions": [],
    "targetUsers": ["aerospace lab"],
    "environment": ["vacuum"],
    "risks": ["thermal runaway"]
  },
  "options": {
    "searchMode": "extended",
    "timeBudgetMs": 600000,
    "viabilityThreshold": 90,
    "guaranteeMode": true,
    "profile": "aerospace"
  }
}
```

Response fields used by FeasibilityAI:
- `summary`, `findings[]`, `confidence`, `success`, `recommendedPath`, `attempts[]`
