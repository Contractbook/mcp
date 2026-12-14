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

| Variable               | Required | Default                        |
| ---------------------- | -------- | ------------------------------ |
| `CONTRACTBOOK_API_KEY` | yes      | —                              |
| `CONTRACTBOOK_APP_URL` | no       | `https://app.contractbook.com` |

`CONTRACTBOOK_APP_URL` is the web-app host used to build the document and space
links returned by the tools.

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
| `list_documents`                | Lists documents and the space each is in, with filtering, sorting and cursor-based pagination                |
| `search_documents`              | Full-text search across document content and attachments, with match snippets                                |
| `get_document_content`          | Returns a document's full text as markdown and OCR text of attachments; optionally its data fields and space |
| `list_templates`                | Lists the contract templates available to the user                                                           |
| `get_template`                  | Returns a template's details, including its data fields                                                      |
| `create_document_from_template` | Creates a draft document from a template, with optional overrides                                            |
| `list_spaces`                   | Lists the top-level spaces, the sub-spaces of a space, or the spaces matching a name                         |
| `create_space`                  | Creates a top-level space or a sub-space                                                                     |
| `rename_space`                  | Renames a space                                                                                              |
| `move_space`                    | Moves a space, with its documents and sub-spaces, into another space                                         |
| `delete_space`                  | Deletes an empty space                                                                                       |
| `move_documents`                | Moves documents into a space                                                                                 |

The tools that only read are `list_documents`, `search_documents`,
`list_templates`, `get_template` and `list_spaces`. `get_document_content` reads
too, but with `include_data_fields` or `include_space` it records that the user
opened the document, as the web app does.

`create_document_from_template` creates a draft. Drafts are not sent for
signature — the returned url opens the draft in the web app for review.

### Spaces

The space tools work on the spaces documents are organised in, and refuse the
spaces for templates. What a user can do in a space follows their permissions
on it, which `list_spaces` reports: `view_space_content` to see its documents,
`manage_space_content` to move documents into it, `link_documents` to link its
documents to other documents, and `manage` to rename, move or delete it and to
create sub-spaces in it.

- Moving a document or a space changes who can see it: people who had it
  through the old space lose it, and the people the target space is shared with
  get it.
- A change in a space that belongs to another company, or sits inside one,
  needs the user's approval, because that company's members see it. The tool
  refuses and asks the model to get the approval; once the user agrees, the
  model calls it again with `user_approved: true`. The tools check every space
  above the one they change for this.
- `move_documents` moves all the given documents or none, at most 50 per call.
  A document leaves the space it was in among the company's spaces.
- `delete_space` only deletes a space with no documents and no sub-spaces.
- `move_space` is carried out by Contractbook in the background. The tool waits
  a few seconds for it and answers `moved`, `already_there`, or `in_progress`
  when a large space takes longer. A move that is seen to fail, or that leaves
  the space somewhere other than the target, is reported as an error; one that
  fails at once usually shows as `in_progress`.
- While a space is being moved, the tools refuse to change it, or anything in
  it, as the web app does. They can't tell while the move is still queued, and
  `move_documents` checks only its target, so documents can still be moved out.
  The `in_progress` answer tells the model to leave the space and the target
  alone until the move shows up.
- The public API can only show a space's tree and create a sub-space, so the
  space tools use the routes the web app uses (`/workspaces` and `/user`), as
  `search_documents` and `get_document_content` already do for documents. A
  change to those routes can break them without a new API version.

## Testing

```sh
pnpm run check
pnpm run lint
pnpm test
```
