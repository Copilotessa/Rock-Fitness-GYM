---
type: dashboard
tags: [home]
---
# Gym Rock — Project Hub

> Single entry point. Pin this note.

## Navigate
- **Project**: [[Project Overview]] · [[Roadmap]] · [[Glossary]] · [[Decision Log]]
- **Product**: [[Requirements]] · [[Feature Index]] · [[User Personas]]
- **Architecture**: [[System Architecture]] · [[Tech Stack]] · [[Data Model]] · [[API Reference]]
- **Development**: [[Dev Setup]] · [[Git Workflow]] · [[Backlog]] · [[Bug Tracker]]
- **Design**: [[Design System]] · [[Sitemap & Flows]]
- **Operations**: [[Deployment]] · [[Environments]] · [[Runbook]]
- **Meetings**: [[Meetings Index]]

## Active work
```dataview
TABLE status, priority
FROM "02 Product/Features"
WHERE status != "done" AND status != "cancelled"
SORT priority ASC
```

## Open bugs
```dataview
TABLE severity, status, created
FROM "04 Development/Bugs"
WHERE status != "fixed" AND status != "wontfix"
SORT severity ASC
```

## Recent decisions
```dataview
TABLE status, date
FROM "01 Project/Decisions"
WHERE type = "decision"
SORT date DESC
LIMIT 5
```

*(Dataview queries need the free Dataview community plugin. Everything else works without plugins.)*
