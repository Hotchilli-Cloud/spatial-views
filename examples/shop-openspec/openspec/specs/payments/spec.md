# payments Specification

## Purpose
Charging cards through the payment provider.

## Requirements
### Requirement: Charge once
The payments service SHALL charge an order at most once, using the order id as the idempotency key.

#### Scenario: Retry
- **WHEN** the same charge is sent twice
- **THEN** the card is charged once
