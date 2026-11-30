# Email provider "v2" - API reference

This is the documentation the new provider gives you. The provider runs locally as the
`fake-email-v2` container (`http://fake-email-v2:4001` inside Docker, `http://localhost:4001` from the laptop).

## Authentication

Every request to `/v2/messages` needs the header:

```
Authorization: Bearer <API key>
```

The demo key is `demo-key-v2`. In `docker-compose.yml` it comes from the variable `EMAIL_V2_API_KEY`.
The key must stay on the server side (worker configuration), never in browser code or in a commit (C-T2).

## Send a message

`POST /v2/messages` with a JSON body:

```json
{
  "recipient": { "address": "student1@queueflow.test" },
  "content": { "title": "Your turn: ticket #7", "body": "Please go to Counter 1 now." },
  "dedupeId": "<ticket id>:<call version>"
}
```

| Field | Required | Meaning |
|---|---|---|
| `recipient.address` | yes | Email address. Must contain `@`. |
| `content.title` | yes | Subject line. |
| `content.body` | yes | Text of the message. |
| `dedupeId` | no | If the same `dedupeId` is sent again, the provider does **not** send a second message. |

### Responses

| Status | Body | Meaning |
|---|---|---|
| `200` | `{ "messageId": "v2-12", "state": "queued" }` | Accepted. |
| `200` | `{ "messageId": "v2-12", "state": "duplicate" }` | Same `dedupeId` was already accepted; nothing new is sent. |
| `400` | `{ "error": { "code": "bad_request", "retryable": false, ... } }` | The request body is wrong. Do not retry. |
| `401` | `{ "error": { "code": "unauthorized", "retryable": false, ... } }` | Missing or wrong API key. Do not retry. |
| `422` | `{ "error": { "code": "invalid_recipient", "retryable": false, ... } }` | The address is not valid. Do not retry. |
| `429` | `{ "error": { "code": "rate_limited", "retryable": true, ... } }` + header `Retry-After: 5` | Too many requests. Try again later. |
| `503` | `{ "error": { "code": "unavailable", "retryable": true, ... } }` | Provider temporarily down. Try again later. |

Every error body has `error.retryable`. A timeout or a refused connection should also be treated as
"try again later".

## Differences from the current provider (fake-email, v1)

| | v1 (`HttpEmailSender`) | v2 |
|---|---|---|
| Endpoint | `POST /send` | `POST /v2/messages` |
| Authentication | none | `Authorization: Bearer <key>` |
| Body | flat `{ to, subject, text, idempotencyKey }` | nested `{ recipient: { address }, content: { title, body }, dedupeId }` |
| Success | `202 { id }` | `200 { messageId, state }` |
| Errors | status code only | status code + `error.retryable` |

## Test helpers (not part of the real API)

| Endpoint | Purpose |
|---|---|
| `POST /admin/fail-mode` `{ "on": true }` | Answer `503` to every message. |
| `POST /admin/rate-limit` `{ "on": true }` | Answer `429` to every message. |
| `GET /admin/sent` | List accepted messages. |
| `POST /admin/reset` | Clear messages and switch both modes off. |
