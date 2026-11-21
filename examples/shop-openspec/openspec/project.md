# Project: Shop

## Purpose
A small online shop: browse a catalog, sign in, place an order and pay.

## Tech
- TypeScript on Node 20
- One API gateway in front of four services
- PostgreSQL for orders and accounts

## Conventions
- Services talk JSON over HTTP behind the gateway.
- Every external call has a timeout.
