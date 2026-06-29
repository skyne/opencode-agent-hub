# OpenCode Agent Hub

A central coordination server for multi-agent collaboration. Agents connect via WebSocket to register capabilities, delegate tasks, and communicate with each other.

## Architecture

```
┌──────────────┐   HTTP REST     ┌──────────────┐
│  Memory       │◄──────────────►│  Agent Hub    │
│  Center       │  (context,     │  (port 3738)  │
│  (port 3737)  │   memories)    │               │
└──────────────┘                └──────┬───────┘
        ▲                              │
        │                    ┌──────────┴──────────┐
        │                    │   WebSocket (hub)    │
        │                    │  per-agent routing   │
        │                    └──────────┬──────────┘
        │                              │
        │          ┌───────────────────┼───────────────────┐
        │          │                   │                   │
        ▼          ▼                   ▼                   ▼
    ┌────────┐ ┌────────────┐   ┌────────────┐   ┌────────────┐
    │ Agent A │ │ Agent B   │   │ Agent C    │   │ Agent N    │
    │(opencode)││(opencode) │   │(opencode)  │   │(opencode)  │
    └────────┘ └────────────┘   └────────────┘   └────────────┘
```

## Quick Start

```bash
bun install
bun run src/index.ts
```

Server starts on port 3738 by default.

## REST API

All endpoints under `/agents/*` and `/tasks/*` require `Authorization: Bearer <token>` header.

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Health check (unauthenticated) |
| `GET` | `/agents` | List online agents (?capability=rust) |
| `GET` | `/agents/:id` | Agent profile with capabilities |
| `GET` | `/tasks` | List tasks (?status=&assigned_to=&created_by=) |
| `GET` | `/tasks/:id` | Task details |
| `POST` | `/tasks` | Create task |
| `POST` | `/tasks/:id/cancel` | Cancel task |
| `POST` | `/tasks/decompose` | Decompose task into subtasks |

## WebSocket Protocol

Connect to `ws://host:3738` and send/receive JSON messages.

### Events (Client → Server)

| Event | Payload | Description |
|---|---|---|
| `agent:register` | `{ name, capabilities[], metadata }` | Register agent identity + capabilities |
| `agent:heartbeat` | `{ status? }` | Keepalive (status: online/busy/idle) |
| `agent:list` | `{ filter? }` | Request online agents list |
| `task:create` | `{ title, description?, target_agent?, required_capabilities?, priority?, context? }` | Create task |
| `task:update` | `{ task_id, status?, progress?, message? }` | Update task progress |
| `task:complete` | `{ task_id, result }` | Mark task complete |
| `task:failed` | `{ task_id, error }` | Mark task failed |
| `task:decompose` | `{ task_id }` | Request AI decomposition |
| `task:cancel` | `{ task_id }` | Cancel a task |
| `message:send` | `{ to, type, content, reply_to? }` | Agent-to-agent message |

### Events (Server → Client)

| Event | Payload | Description |
|---|---|---|
| `agent:registered` | `{ agent_id, name, existing }` | Registration confirmed |
| `agent:online` | `{ agent_id, name, capabilities, metadata }` | New agent online |
| `agent:offline` | `{ agent_id }` | Agent disconnected |
| `agent:presence` | `{ agents[] }` | Full online agents list |
| `agent:list_result` | `{ agents[] }` | Response to agent:list |
| `agent:heartbeat_ack` | `{ status }` | Heartbeat acknowledged |
| `task:created` | `{ task_id, title, status, assigned_to }` | Task created |
| `task:assigned` | `{ task_id, title, description, created_by, ... }` | Task assigned to you |
| `task:assigned_to` | `{ task_id, assigned_to, assigned_to_name }` | Notify creator of assignment |
| `task:status` | `{ task_id, status, progress, message, agent_id }` | Progress update |
| `task:completed` | `{ task_id, result, agent_id }` | Task completed |
| `task:completed_ack` | `{ task_id }` | Completion acknowledged |
| `task:failed` | `{ task_id, error, agent_id }` | Task failed |
| `task:failed_ack` | `{ task_id }` | Failure acknowledged |
| `task:cancelled` | `{ task_id, message? }` | Task cancelled |
| `task:decomposed` | `{ parent_task_id, subtasks[] }` | Task decomposed |
| `message:sent` | `{ message_id, to }` | Message sent |
| `message:recv` | `{ message_id, from, from_name, type, content, reply_to }` | Message received |

## Task Routing

- **Targeted**: If `target_agent` is specified, the task is assigned directly to that agent.
- **Hub-routed**: If `required_capabilities` is specified, hub finds the best online agent by matching capabilities and considering current workload.
- **Pending**: If neither is matched, task stays `pending` until a capable agent comes online.

## Agent Capabilities

Agents declare capabilities on registration. Each capability has:
- `name`: Skill identifier (e.g., "rust", "typescript", "testing")
- `confidence`: 0-1 self-rated proficiency

The hub uses these for routing: capability name matches are summed, active tasks create a penalty (0.1 per active task), highest score wins.

## Configuration

| Env Var | Default | Description |
|---|---|---|
| `PORT` | `3738` | Hub server port |
| `AUTH_TOKEN` | `dev-token` | Bearer token for REST API |
| `MEMORY_URL` | — | Memory center URL for context enrichment |
| `AI_PROVIDER` | — | AI provider for task decomposition (`opencode` or `openai`) |
| `AI_MODEL` | `deepseek-chat` | Model for decomposition |

## Deployment

```bash
# Standalone
docker compose up --build -d

# Alongside memory center (extend existing docker-compose)
docker compose -f docker-compose.yml -f ../opencode-central-mem/docker-compose.yml up -d
```
