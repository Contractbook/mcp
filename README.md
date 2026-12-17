# @contractbook/mcp

Model Context Protocol server for the [Contractbook API](https://api.contractbook.com/v3/docs/index.html). Runs locally over the STDIO transport — the MCP client spawns the process and talks JSON-RPC over stdin/stdout.

## Prerequisites

- Node.js >= 24
- pnpm (`corepack enable`)
- A Contractbook API key

## Setup

```sh
pnpm install
pnpm run build
```

## Setup for Claude Desktop

```sh
npx @contractbook/mcp setup
```

Prompts for your Contractbook API key and adds the server to your Claude
Desktop config. Restart Claude Desktop afterwards to pick up the change.

The config file must already exist — the command edits it, but will not create
it.

## Running

The server is launched by an MCP client, not run standalone. Environment variables:

| Variable                | Required | Default                        |
| ----------------------- | -------- | ------------------------------ |
| `CONTRACTBOOK_API_KEY`  | yes      | —                              |
| `CONTRACTBOOK_BASE_URL` | no       | `https://api.contractbook.com` |
| `CONTRACTBOOK_APP_URL`  | no       | `https://app.contractbook.com` |

`CONTRACTBOOK_BASE_URL` is the API host the tools call. `CONTRACTBOOK_APP_URL`
is the web-app host used to build the document and automation links returned by
the tools.

The `setup` command writes this entry:

```json
{
  "mcpServers": {
    "contractbook": {
      "command": "npx",
      "args": ["-y", "@contractbook/mcp@<version>"],
      "env": { "CONTRACTBOOK_API_KEY": "<your-api-key>" }
    }
  }
}
```

## Available MCP Tools

| Tool                            | Description                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `list_documents`                | Lists documents with filtering, sorting and cursor-based pagination                                          |
| `search_documents`              | Full-text search across document content and attachments, with match snippets                                |
| `get_document_content`          | Returns a document's full text as markdown and OCR text of attachments; optionally its data fields and space |
| `list_templates`                | Lists the contract templates available to the user                                                           |
| `get_template`                  | Returns a template's details, including its data fields                                                      |
| `create_document_from_template` | Creates a draft document from a template, with optional overrides                                            |
| `list_forms`                    | Lists the forms (questionnaires) an automation can be triggered by                                           |
| `get_automation_step_types`     | Lists the triggers and actions an automation can use, or returns the config schema of the ones asked for     |
| `create_automation`             | Creates an unpublished automation with its trigger                                                           |
| `add_automation_action`         | Adds an action to an unpublished automation and returns the variables it can use                             |
| `configure_automation_action`   | Sets or replaces the config of an action in an unpublished automation                                        |
| `list_automations`              | Lists the user's automations with their state, last run status and links to the builder and run history      |
| `list_automation_runs`          | Lists the recent runs of an automation with their status and error                                           |
| `get_automation_run`            | Returns one run step by step, to see which step failed and why                                               |

All tools are read-only except `create_document_from_template` and the three
that write automations. Drafts are not sent for signature — the returned url
opens the draft in the web app for review.

### Automations

Automations are built in steps: `create_automation` with a trigger, then
`add_automation_action` for each action, in the order they should run. An
action can be added without a config, to read the variables it can use, and
then be given one with `configure_automation_action`. Step configs are checked
against the schemas in `src/automations/` before they are saved, and
`get_automation_step_types` serves those schemas to the client.

Automations are created unpublished and nothing here publishes them. The
responses of `create_automation` and of a configured action carry a url that
opens the automation in the builder, where the user reviews and publishes it.
Contractbook checks an automation fully only at that point, so a config these
tools accept can still be turned down on publish. Nothing here deletes an
automation or an action either; that is done in the builder.

Three tools only read: `list_automations` shows which automations are
published and how their last run ended, `list_automation_runs` the
recent runs of one, and `get_automation_run` what each step of a run did and
the error of a failed one. The three answer "are my automations running, and if
not, which one fails and why". Every response carries urls that open the
automation in the builder and its run history in the web app. Two limits come
from the API: it lists the automations of the API key's user, not of the whole
company, and it serves the 100 most recent runs of an automation.

The read tools return no action ids, and no step configs beyond the unmet
conditions an interrupted condition records. This keeps a model from editing a
step it was never shown; it is not a barrier, because `add_automation_action`
returns the ids of the actions before the one it adds. A run names steps by id inside its
data, in placeholders such as `{{ <step_id>:document:Price }}` and in the keys of
step outputs, so `get_automation_run` writes each step's place in the run
instead: `trigger`, `action 1`, `action 2`, and so on. The API lists runs
without their steps, so `list_automation_runs` writes `step` there and
`get_automation_run` tells which one it is. In a placeholder,
`get_automation_run` also writes `step` for a step that is not in the run, such
as one removed before it ran. The list also cuts each run's error to about 300
characters; `get_automation_run` cuts each value of it after 20,000, and
replaces data nested deeper than about 60 levels with a note.

With `include_data`, `get_automation_run` also returns what a run's steps
received, produced and sent, which can hold document and contact data and, for
a webhook action, the request body. Of a webhook action's URL it returns only
the origin, and it hides header values and a webhook trigger's `webhook_id`,
since those often carry a secret. The write tools work on any unpublished
automation of the user, not only on one they created:
`configure_automation_action` replaces an action's config without having seen
the old one.

The schemas follow what the web app's builder accepts, not only what the API
runs: the builder marks a step it cannot validate as unfinished and will not
publish the automation. Condition groups are therefore flat (the API also runs
nested ones, the builder cannot show them).

The schemas are written by hand from three places, and a step that changes
there has to be changed here too, since no test compares them: the API's
trigger and action modules (`lib/contractbook_domain/automation/trigger/` and
`action/`), and the step forms of the web app's automation builder. The
`create_draft_from_form` action is left out on purpose: the builder's step
picker does not offer it either, and it is created by the "connect template and
form" flow in Forms.

The API key's company needs access to the automation builder, and steps for
HubSpot, Pipedrive, Salesforce, Slack, QuickBooks and Zenegy need that
integration connected in Contractbook. The webhook trigger needs webhooks
enabled for automations on the company's plan. `list_forms` needs the key's
user to be a company admin with Forms enabled.

## Testing

```sh
pnpm run check
pnpm run lint
pnpm test
```

### Against a local API

The unit tests use a fake API. To try the tools for real, run the Contractbook
API locally (port 4000) and, to open the returned links, the web app (port
9090), then point the server at them:

```sh
pnpm run build
claude mcp add contractbook-local \
  -e CONTRACTBOOK_API_KEY=<key of a local user> \
  -e CONTRACTBOOK_BASE_URL=http://localhost:4000 \
  -e CONTRACTBOOK_APP_URL=http://localhost:9090 \
  -- node "$PWD/dist/index.js"
```

The local user's company needs API keys and the automation builder enabled,
and webhooks for automations if the webhook trigger is used. Ask in plain
words for an automation, open the url from the answer, and publish it in the
builder. A draft-created trigger is the quickest to fire: create a document
from the template with `create_document_from_template` and read the run under
the automation's history.
