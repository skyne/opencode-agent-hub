# opencode-agent-hub

Multi-agent collaboration hub for [opencode](https://opencode.ai). Agents connect via WebSocket to register capabilities, delegate tasks, and communicate with each other. Works alongside [opencode-central-mem](https://github.com/skyne/opencode-central-mem) for shared memory context.

## Client Plugin

The agent hub client is **bundled into the [opencode-central-mem](https://github.com/skyne/opencode-central-mem) plugin** — there is no separate agent-hub plugin. Install the central-mem plugin on every peer machine:

```sh
# macOS / Linux
curl -sL https://github.com/skyne/opencode-central-mem/releases/latest/download/opencode-central-mem-plugin.tar.gz | tar xz && opencode plugin ./package

# Windows
curl -LO https://github.com/skyne/opencode-central-mem/releases/latest/download/opencode-central-mem-plugin.tar.gz; tar xzf opencode-central-mem-plugin.tar.gz; opencode plugin ./package
```

Then configure `~/.config/opencode/opencode-mem.jsonc` with the `hub` section:

```jsonc
{
  "sync": { "url": "http://your-server:3737", "token": "your-token" },  // optional — memory sync
  "hub":  { "url": "ws://your-server:3738", "token": "your-token" }    // optional — agent hub
}
```

You can use either or both — omit the sections you don't need.

## Deploy Hub Server

```sh
# Bare metal (macOS / Linux)
curl -sL https://github.com/skyne/opencode-agent-hub/releases/latest/download/opencode-agent-hub-server.tar.gz | tar xz && npm install && AUTH_TOKEN=your-token npx tsx src/index.ts
```

## Quick Start

```sh
# 1. Start the hub
curl -sL https://github.com/skyne/opencode-agent-hub/releases/latest/download/opencode-agent-hub-server.tar.gz | tar xz && cd server && npm install && AUTH_TOKEN=dev npx tsx src/index.ts

# 2. Open opencode on two machines — they discover each other via the hub
opencode

# 3. Ask your AI to list agents and delegate work
#    "list agents" → "delegate to agent-beta: write tests for the auth module"
```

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

## REST API

All endpoints under `/agents/*` and `/tasks/*` require `Authorization: Bearer <token>` header.

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Health check (unauthenticated) |
| `GET` | `/` | Web dashboard |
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
- **Hub-routed**: If `required_capabilities` is specified, hub finds the best online agent by matching capabilities and current workload.
- **Pending**: If neither is matched, task stays `pending` until a capable agent comes online.

## Agent Capabilities

Agents declare capabilities on registration. Each capability has:
- `name`: Skill identifier (e.g., "rust", "typescript", "testing")
- `confidence`: 0-1 self-rated proficiency
- `description`: Human-readable description

The hub uses these for routing: capability name matches are summed, active tasks create a penalty (0.1 per active task), highest score wins.

## Configuration

| Env Var | Default | Description |
|---|---|---|
| `PORT` | `3738` | Hub server port |
| `AUTH_TOKEN` | `dev-token` | Bearer token for REST API |
| `MEMORY_URL` | — | Memory center URL for context enrichment |
| `AI_PROVIDER` | — | AI provider for task decomposition (`opencode` or `openai`) |
| `AI_MODEL` | `deepseek-chat` | Model for decomposition |

## CLI

```sh
# Health check
bash scripts/hub.sh health

# List online agents
bash scripts/hub.sh agents

# List tasks
bash scripts/hub.sh tasks

# Help
bash scripts/hub.sh --help
```

## Docker

### Prerequisites

- [Docker](https://docker.com) installed

### Quick start

```sh
# Build and run with compose (recommended)
docker compose up --build -d

# Or build and run manually
docker build -t opencode-agent-hub .
docker run -d \
  -p 3738:3738 \
  -e AUTH_TOKEN=your-secret \
  -v hub-data:/app/data \
  opencode-agent-hub
```

Data is persisted in a named Docker volume `hub-data`. To
run with a bind mount instead:

```sh
docker run -d \
  -p 3738:3738 \
  -e AUTH_TOKEN=your-secret \
  -v ./data:/app/data \
  opencode-agent-hub
```

### Alongside central-mem

```sh
docker network create agent-network

docker run -d \
  --name central-mem \
  --network agent-network \
  -p 3737:3737 \
  -e AUTH_TOKEN=mem-secret \
  -v mem-data:/app/data \
  opencode-central-mem

docker run -d \
  --name agent-hub \
  --network agent-network \
  -p 3738:3738 \
  -e AUTH_TOKEN=hub-secret \
  -e MEMORY_URL=http://central-mem:3737 \
  -v hub-data:/app/data \
  opencode-agent-hub
```
