# Uday CLI

A command-line interface for interacting with Uday.

## Installation

To install the Uday CLI globally, run:

```bash
npm install -g @prossima-ai/Beta-App-ProssimaAI-cli
```

### Linux

Uday CLI depends on [`keytar`](https://www.npmjs.com/package/keytar) for storing credentials. On
Linux, `keytar` requires `libsecret` to be installed.

Depending on your distribution, you will need to run the following command:

- Debian/Ubuntu: `sudo apt-get install libsecret-1-dev`
- Red Hat-based: `sudo yum install libsecret-devel`
- Arch Linux: `sudo pacman -S libsecret`

## Usage

The Uday CLI allows you to manage your Uday authentication session and chat with Uday agents.

```bash
uday [command] [options]
```

When no command is provided, the `chat` command will be used by default.

### Commands

- **`login`**: Authenticate with your Uday account.
  - `uday login`
  - `uday login --force`: Force re-authentication even if already logged in.
- **`status`**: Check your current authentication status.
  - `uday status`
- **`logout`**: Log out from your Uday account.
  - `uday logout`
- **`skill:init`**: Install the Uday skill for coding CLIs (Claude Code, Codex).
  - `uday skill:init`
- **`chat`**: Chat with a Uday agent (default command).
  - `uday chat` or simply `uday`
  - Optional: `--sId <sId>` or `-s <sId>` to specify the agent sId to use directly
  - Optional: `--auto` to automatically accept all file edit operations without prompting
- **`help`**: Display help information.
  - `uday help`

### Headless Authentication

The Uday CLI supports headless authentication for automated workflows and CI/CD environments. This allows you to authenticate without interactive prompts by providing credentials via environment variables or command-line arguments.

#### Usage

**Method 1: Environment Variables (Recommended)**

Set the following environment variables:

```bash
export UDAY_API_KEY="sk_your_api_key_here"
export UDAY_WORKSPACE_ID="ws_abc123"
```

Then run any command normally:

```bash
uday [command]
```

**Method 2: Command-line Arguments**

Pass both required parameters with any command:

```bash
uday [command] --workspaceId <workspace-id> --key <your-api-key>
```

#### Parameters

- `UDAY_API_KEY` (env) or `--api-key` (flag): Your API key for authentication
- `UDAY_WORKSPACE_ID` (env) or `--wId` (flag): Your workspace ID

**Note:** Command-line flags take precedence over environment variables. If both are set, the command line flags will be used.

#### Examples

**Using Environment Variables:**

```bash
# Set environment variables once
export UDAY_API_KEY="sk_your_api_key_here"
export UDAY_WORKSPACE_ID="ws_abc123"

# Chat with headless auth
uday chat

# Install the Uday skill
uday skill:init

# Use with specific agent
uday chat --sId 1234567890
```

**Using Command-line Arguments:**

```bash
# Chat with headless auth
uday chat --wId ws_abc123 --api-key sk_your_api_key_here

# Install the Uday skill with headless auth
uday skill:init --wId ws_abc123 --api-key sk_your_api_key_here

# Use with specific agent
uday chat --sId 1234567890 --wId ws_abc123 --api-key sk_your_api_key_here
```

#### When to Use Headless Auth

Headless authentication is particularly useful for:

- Automated scripts and workflows
- CI/CD pipelines
- Server environments without interactive terminals
- Batch processing operations

#### Security Considerations

- **Use environment variables** instead of command-line flags when possible, as command-line arguments may be visible in process lists
- Store API keys securely and avoid committing them to version control
- Consider using secrets management tools for production deployments
- Use `.env` files locally and proper secrets management in CI/CD environments

### Options

- **`-v`, `--version`**: Display the installed CLI version.
- **`-f`, `--force`**: Used with the `login` command to force re-authentication.
- **`--auto`**: Automatically accept all file edit operations without prompting for approval (chat command only).
- **`--help`**: Display help information for the CLI.

### In-Chat Commands

While chatting with an agent, you can use these commands by typing them with a forward slash:

- **`/exit`**: Exit the chat session
- **`/switch`**: Switch to a different agent
- **`/attach`**: Open file selector to attach a file
- **`/clear-files`**: Clear any attached files
- **`/auto`**: Toggle auto-approval of file edits on/off

## Examples

- `uday` (starts a chat with a Uday agent)
- `uday login`
- `uday skill:init`
- `uday chat`
- `uday chat --sId 1234567890`
- `uday chat --auto` (automatically accept all file edits)
- `uday help`

## Development

To set up the development environment:

1. Make sure you have the right version of Node.js installed (`nvm use` in the CLI directory).
2. Install dependencies: `npm install`
3. Build the CLI: `npm run build` or `npm run build:dev` (or `npm run dev` for hot-reloading)
4. Run the CLI locally: `node dist/index.js <command>`
