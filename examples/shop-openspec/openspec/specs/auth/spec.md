# auth Specification

## Purpose
Accounts and sessions.

## Requirements
### Requirement: Sign in
The auth service SHALL issue a session token for a correct email and password.

#### Scenario: Wrong password
- **WHEN** the password is wrong
- **THEN** no token is issued and the answer is 401

### Requirement: Session expiry
A session token SHALL expire after 12 hours.

#### Scenario: Old token
- **WHEN** a token older than 12 hours is used
- **THEN** it is refused
