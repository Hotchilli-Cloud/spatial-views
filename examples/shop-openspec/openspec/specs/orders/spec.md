# orders Specification

## Purpose
Baskets and orders.

## Requirements
### Requirement: Place an order
The orders service SHALL create an order from a basket and ask payments to charge it.

#### Scenario: Payment fails
- **WHEN** the charge is declined
- **THEN** the order stays `pending_payment` and the basket is kept
