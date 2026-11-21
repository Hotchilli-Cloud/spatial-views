# catalog Specification

## Purpose
Products and prices.

## Requirements
### Requirement: List products
The catalog SHALL list products with name, price and stock.

#### Scenario: Out of stock
- **WHEN** a product has no stock
- **THEN** it is listed with `in_stock: false`
