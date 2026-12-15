# In Love AI Team (`@inlove_ai`)

Collaborative, adaptive AI social assistant for **ChatInLove** (Phase 1 & Phase 2 MVP).

## Features (MVP)
- **Single Public Identity**: `@inlove_ai` across private and group chats.
- **Two-Stage Adaptive Participation**:
  - **Stage 1 (Deterministic)**: Filters out trivial banter, enforces per-group cooldown (`GROUP_COOLDOWN_SECONDS`), and catches direct `@inlove_ai` mentions, replies (`replyToSenderId`), and slash commands.
  - **Stage 2 (Gemini AI Decision)**: Evaluates unmentioned group discussions and replies only when adding meaningful value (`RESPOND` vs `STAY_SILENT`).
- **Group Control**: Add `@inlove_ai` to a group to enable AI; remove it to disable. Members can also switch `/ai mode adaptive` or `/ai mode mentions`.
- **Strict Language Guard**: Supports Khmer (`km`) and English (`en`) without mixing unrelated scripts.
- **PostgreSQL Persistence**: Auto-creates `ai_conversation_settings`, `ai_message_events` (idempotency), `ai_context_messages`, and `ai_interactions`.

## Setup
1. Copy `.env.example` to `.env` and fill `DATABASE_URL`, `CHATINLOVE_BOT_TOKEN`, `CHATINLOVE_BOT_USER_ID`, `CHATINLOVE_WEBHOOK_SECRET`, and `GEMINI_API_KEY`.
2. In ChatInLove Bot Settings for `@inlove_ai`, enable `receiveAllGroupMessages: true` and set Webhook URL to `https://<host>/api/v1/webhooks/inlove`.
3. Run:
   ```bash
   npm install
   npm run build
   npm test
   npm start
   ```
