---
type: architecture
tags: [architecture, api]
---
# API Reference
Base URL: `/api/v1`

| Method | Path | Description | Auth |
|---|---|---|---|
| GET | /health | Health check | none |

## Conventions
- JSON everywhere; errors as `{ "error": { "code", "message" } }`
- Pagination: `?page=&limit=`
