# surftracker

Purpose: a surf log, private or shared with a crew. People rate surfs at spots within a pinned location, conditions are looked up for the location, and the app shows its forecast and ranks spots by date, scored for the swell each person prefers.

## Tech stack

Angular single-page app / Node.js 24 TypeScript Lambda / DynamoDB / CDK (C#, .NET 10). Sign-in is Cognito. Conditions come from Open-Meteo.

## Where things are

| Path | What | Doc |
|---|---|---|
| `shared/surf-core` | Types, input rules, tide and similarity logic, scoring, ranking: no input or output | [SYSDOC](shared/surf-core/SYSDOC.md) |
| `backend` | The API, the MCP server, the Open-Meteo client and cache, the local server, the API collection | [SYSDOC](backend/SYSDOC.md) |
| `frontend` | The web app | [SYSDOC](frontend/SYSDOC.md) |
| `infrastructure` | The CDK app | [SYSDOC](infrastructure/SYSDOC.md) |
| `e2e` | The local stack and the browser tests | [SYSDOC](e2e/SYSDOC.md) |
| `config.example.json` | Shape of the deployment settings | [README](README.md) |
| `.github/workflows/build.yml` | Checks run on every pull request; it does not deploy | |

`shared/*`, `backend`, `frontend` and `e2e` are npm workspaces. `infrastructure` is .NET.

## How the pieces connect

```mermaid
flowchart LR
  B[Browser] -->|website| CF[CloudFront] --> S3[(S3)]
  B -->|sign in| C[Cognito]
  B -->|map tiles| OSM[OpenStreetMap]
  B -->|token| A[API Gateway] --> L[API Lambda]
  AI[AI assistant] -->|sign in| C
  AI -->|/mcp| A --> M[MCP Lambda]
  L --> D[(DynamoDB)]
  L -->|not cached yet| O[Open-Meteo]
```
