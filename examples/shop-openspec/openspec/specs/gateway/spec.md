# gateway Specification

## Purpose
The single entry point for the web app: routing, authentication checks and request limits.

## Requirements
### Requirement: Route requests
The gateway SHALL route `/auth/*`, `/catalog/*`, `/orders/*` and `/payments/*` to their services.

#### Scenario: Catalog request
- **WHEN** the web app calls `GET /catalog/products`
- **THEN** the gateway forwards it to the catalog service and returns its answer

### Requirement: Check the session
The gateway SHALL reject a request to `/orders/*` without a valid session token.

#### Scenario: No token
- **WHEN** a request to `/orders` has no session token
- **THEN** the gateway answers 401
