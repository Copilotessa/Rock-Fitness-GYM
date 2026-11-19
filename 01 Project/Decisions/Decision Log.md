---
type: index
tags: [decision]
---
# Decision Log
Architecture and product decisions (ADR style). Create new ones from the **Decision** template.

```dataview
TABLE status, date
FROM "01 Project/Decisions"
WHERE type = "decision"
SORT date DESC
```
