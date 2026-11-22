# API gateway: PRD

## Problem
The frontend should see one API, not three services, and no service should be open to the internet.

## Requirements
1. One base URL for every call the frontend makes.
2. Requests that change data need a valid access token.
3. At most 60 requests a minute per client; more get `429`.
4. Only the frontend's origin may call it from a browser.
