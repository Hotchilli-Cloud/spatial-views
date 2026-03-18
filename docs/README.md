# Spatial Views Documentation

## Doc Structure

```
docs/
├── features/           # Feature Docs (AI reads these)
│   └── *.md           # Tagged to features
├── guides/            # How-to guides (human reference)
│   └── *.md
├── reference/         # API/technical reference
│   └── *.md
└── doc-index.yaml     # Doc tagging/metadata
```

## Doc Tagging

Every doc can be tagged in `doc-index.yaml`:

```yaml
docs:
  - path: "features/stripe-integration.md"
    type: "feature-doc"
    feature_id: "StripeInt101"
    ai_context: true           # Include in AI context

  - path: "guides/getting-started.md"
    type: "guide"
    ai_context: false          # Human only

  - path: "reference/mcp-api.md"
    type: "reference"
    ai_context: true           # AI can reference
```

## Feature Docs (The Important Ones)

Feature Docs are tagged directly to features. When AI builds a feature:

1. Get feature context (modules, connections) via MCP
2. Get Feature Doc (requirements, acceptance criteria)
3. Build with full understanding

### Feature Doc Template

```markdown
---
feature_id: StripeInt101
status: planned
modules:
  - Payment Service
  - Webhook Handler
---

# Stripe Integration

## Overview
[What this feature does]

## Requirements
- [ ] Accept credit card payments
- [ ] Handle webhooks for payment events

## Acceptance Criteria
- Payment flow completes in < 3s
- All webhook events logged

## Technical Notes
[Any implementation guidance]
```

## For AI Context

Only docs with `ai_context: true` are sent to AI. This keeps context clean:

- Feature Docs: YES
- Reference Docs: YES (if relevant)
- Guides: NO (human only)
- Legacy Docs: NO (use to create Feature Docs, not directly)
