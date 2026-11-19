---
type: architecture
tags: [architecture, database]
---
# Data Model

```mermaid
erDiagram
  USER ||--o{ ENTITY : owns
  USER {
    uuid id PK
    string email
    datetime created_at
  }
  ENTITY {
    uuid id PK
    uuid user_id FK
  }
```

## Tables
### users
| Column | Type | Notes |
|---|---|---|
| id | uuid | PK |
