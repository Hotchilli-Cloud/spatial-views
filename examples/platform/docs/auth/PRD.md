# Auth: PRD

## Problem
Shoppers sign in once and the platform trusts them for a while, without each service checking passwords.

## Requirements
1. Sign in with email and password.
2. Access tokens last 15 minutes; refresh tokens last 30 days.
3. Services check tokens with Auth's public keys, without calling Auth each time.
4. Passwords are never stored in plain text.
