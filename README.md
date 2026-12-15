# In Love AI Team (`@in_love_assistance_bot`)

Collaborative, adaptive AI social assistant for **ChatInLove** (Phases 1–6).

## Features
- **Single Public Identity**: `@in_love_assistance_bot` across private and group chats.
- **Two-Stage Adaptive Participation**:
  - **Stage 1 (Deterministic)**: Filters out trivial banter, enforces per-group cooldown (`GROUP_COOLDOWN_SECONDS`), and catches direct `@in_love_assistance_bot` mentions, replies (`replyToSenderId`), inline callbacks, and slash commands.
  - **Stage 2 (Gemini AI Decision)**: Evaluates unmentioned group discussions and replies only when adding meaningful value (`RESPOND` vs `STAY_SILENT` vs `USE_SKILL`).
- **Scoped Memory & Consent**: Isolated `PRIVATE_USER` vs `GROUP` scopes with `/remember <fact>`, `/memories`, `/forget <id>`, and `/memory off|on`.
- **Group Collaboration & Tasks**: `/tasks`, `/task add <title>`, `/summary`, and inline buttons (`Accept`, `Decline`, `Mark Done`) backed by `ai_tasks` & `ai_task_members`.
- **PowerPoint Presentation Creator**: `/slides <topic>` generates an outline with inline `[✅ Generate .pptx]` and `[✏️ Revise Outline]` buttons, then builds a 16:9 `.pptx` via `PptxGenJS` and uploads it with `/api/bot-api/sendMedia`.
- **Research & File Attachment Processing**: `/research <topic>` delivers structured technical comparisons, risks, and action plans; uploaded images (`PNG/JPG/WEBP`), `PDF`, and text files (`TXT/MD/CSV/JSON`) are safely validated and analyzed via Gemini multimodal.
- **Typing Indicator & Bidirectional Voice**: Broadcasts real-time `TYPING` / `RECORD_VOICE` status via `/api/bot-api/sendChatAction`, understands incoming voice notes (`audio/*`), and replies with spoken WAV audio via Gemini 3.8 TTS (`/voice <text>` or automatic voice-to-voice replies).
- **Group Control**: Add `@in_love_assistance_bot` to a group to enable AI; remove it to disable. Members can also switch `/ai mode adaptive` or `/ai mode mentions`.
- **Strict Language Guard**: Supports Khmer (`km`) and English (`en`) without mixing unrelated scripts.
- **PostgreSQL Persistence**: Auto-creates `ai_conversation_settings`, `ai_message_events`, `ai_context_messages`, `ai_interactions`, `ai_memories`, `ai_user_preferences`, `ai_tasks`, `ai_task_members`, and `ai_agent_jobs`.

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
