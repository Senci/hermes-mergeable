# Mergeable for Hermes

![Mergeable: a helmeted bust watches three merge requests pass through GitLab](docs/assets/cover.jpg)

[![Release](https://img.shields.io/github/v/release/Senci/hermes-mergeable?labelColor=1e1033&color=8b5cf6&style=flat-square)](https://github.com/Senci/hermes-mergeable/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/Senci/hermes-mergeable/check.yml?branch=main&label=CI&labelColor=1e1033&style=flat-square)](https://github.com/Senci/hermes-mergeable/actions/workflows/check.yml)
[![Hermes 1.0.8 or newer](https://img.shields.io/badge/Hermes-%3E=_1.0.8-8b5cf6?labelColor=1e1033&style=flat-square)](https://github.com/NousResearch/hermes-agent)
[![Hermes Marketplace](https://img.shields.io/badge/Marketplace-listed-8b5cf6?labelColor=1e1033&style=flat-square)](https://hermes-agent.nousresearch.com/marketplace/mergeable)
[![MIT license](https://img.shields.io/badge/license-MIT-8b5cf6?labelColor=1e1033&style=flat-square)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Senci/hermes-mergeable?labelColor=1e1033&color=8b5cf6&style=flat-square)](#star-history)

**Your open GitLab merge requests in Hermes Desktop: rebase, merge, and an audit of every Renovate bump.**

> `git push --force` is a strategy. This is a better one.

[Install](#install) | [Use](#use) | [Settings](#settings) | [How it works](#how-it-works) | [Safety](#safety-and-privacy) | [Troubleshooting](#limits-and-troubleshooting) | [Docs](#documentation) | [Development](#development)

## What it does

- **One list.** Open merge requests (MRs) of every project you are a member of, sorted by urgency. Filter by mine,
  Renovate or colleagues.
- **Careful merges.** Each merge asks first. The backend then re-reads the MR, rebases at most once, waits for a green
  pipeline and merges exactly the commit you saw.
- **Trivial batch.** One button lands every MR that matches your rules, one at a time, and stops at the first failure.
- **Renovate audits.** Code collects release notes, changelogs and security advisories. A model without tools then rates
  them: how important, how easy, merge or hold.
- **Notifications.** Seven events, each with its own switch.
- **Hands off colleagues' work.** Their MRs are read-only.

![The full page with the table and the Renovate audit cards](docs/assets/page.png)

## Install

You need:

- Hermes Agent and Hermes Desktop 1.0.8 or newer
- [`glab`](https://gitlab.com/gitlab-org/cli), logged in to your GitLab host
- for Renovate audits, a Hermes login for the `anthropic` provider

```sh
glab auth status                          # logged in?
hermes plugins install mergeable --enable
```

The desktop half of a plugin starts switched off. In Hermes Desktop open **Capabilities > Plugins** and switch on
**Mergeable**. If Hermes was already running, restart the backend or the app once so the plugin's routes load.

If you don't use gitlab.com, set `gitlab_host` as shown under [Settings](#settings).

Later: `hermes plugins update mergeable` updates it, `hermes plugins remove mergeable` removes it.

## Use

Open the pane with `Ctrl+Alt+M` (`Cmd+Option+M` on macOS), from the sidebar, or with **Show Mergeable** in the command
palette.

| To | Read |
|---|---|
| merge one MR | [Merge one MR](docs/how-to/merge-one-mr.md) |
| land all the small ones | [Land the trivial batch](docs/how-to/land-trivial-batch.md) |
| keep a dependency back | [Hold a Renovate package](docs/how-to/hold-renovate-package.md) |
| rate a bump again | [Re-audit a Renovate MR](docs/how-to/re-audit.md) |

<img src="docs/assets/pane.png" width="420" alt="The Mergeable pane with twelve example merge requests">

The screenshots show invented merge requests from [docs/fixtures/example.json](docs/fixtures/example.json).

## Settings

In Hermes Desktop under **Settings > Plugins > Mergeable > Agent settings**, or with `hermes plugins config mergeable`.
The ones most people change:

| Key | Default | Meaning |
|---|---|---|
| `gitlab_host` | `gitlab.com` | your GitLab host name, without `https://` |
| `include_groups` | empty | list only projects in these groups. Empty means all of yours |
| `renovate_usernames` | empty | accounts that count as Renovate, for a self-hosted Renovate that runs as an ordinary user |
| `auto_audit` | `true` | audit a Renovate MR when its commit changes |
| `audit_models` | `claude-haiku-5-5`, `claude-opus-5-5` | cheapest first. The next one runs if the first is not sure |
| `trivial_title_prefixes` | `chore`, `ci`, `docs`, `build` | which of your own MRs count as trivial |
| `merge_wait_minutes` | `45` | longest wait for a green pipeline |

All keys, and the display options, are in the [settings reference](docs/reference/settings.md).

## How it works

![How the plugin is wired](docs/assets/wiring.svg)

A merge, from click to commit:

```mermaid
flowchart LR
  C["You confirm"] --> R["Re-read the MR"]
  R -- "head moved" --> X["Stop"]
  R --> B["Rebase,<br/>at most once"]
  B --> G["Wait for green"]
  G -- "red or too late" --> X
  G --> M["Merge that exact commit"]
```

[Architecture](docs/explanation/architecture.md) shows the parts, and [Decisions](docs/explanation/decisions.md) the
reasons.

## Safety and privacy

- The plugin uses your own `glab` login and stores no token.
- Every merge and every batch needs your confirmation in a dialog. Only one write job runs per project.
- For audits, release notes and advisories are fetched from GitHub without a token. The model that rates them has no
  tools, because release notes are text by strangers.
- To find the session behind a branch, the plugin reads the session databases of your profiles. It never writes to them.
- Its own data is in `$HERMES_HOME/mergeable/`: audits, a cache, and `actions.log` with one line per write.

## Limits and troubleshooting

| What you see | Why | What to do |
|---|---|---|
| No **Mergeable** tab | the desktop half is off | switch it on under **Capabilities > Plugins** |
| An empty list or a login error | `glab` is not logged in to that host | `glab auth status --hostname <host>`, then check `gitlab_host` |
| A disabled button | draft, conflict, red pipeline or a colleague's MR | hover over it for the reason |
| The batch refuses to start | something changed since you opened the dialog | open it again |
| Audits run twice | two agents watch the same projects | turn off `auto_audit` on one of them |

- With several machines, install the plugin and log in with `glab` on each backend. Audits are not shared between agents.
- The colour of an MR's age skips weekends and the public holidays of Hamburg. Other regions are not supported yet.

## Documentation

| Kind | Read this when you want to |
|---|---|
| [Tutorial](docs/tutorial/getting-started.md) | set it up and get to know the pane |
| [How-to guides](docs/how-to/README.md) | get a specific task done |
| [Reference](docs/reference/README.md) | look up routes, settings, icons and notifications |
| [Explanation](docs/explanation/architecture.md) | understand how it is built, and [why](docs/explanation/decisions.md) |
| [Releases](https://github.com/Senci/hermes-mergeable/releases) | see what changed |

## Development

Tests need Python 3.11+ and Node.js 22+. The rebuild also needs npm.

```sh
python3 -m unittest discover -s tests -v
node tests/desktop.test.mjs
node scripts/docs-shots.mjs --check --out "$(mktemp -d)"   # do the screenshots match the code?
sh scripts/rebuild.sh                                      # desktop/src -> desktop/plugin.js
```

Commit the source and the rebuilt bundle together: CI fails if they differ. After a visible change, also
[refresh the screenshots](docs/how-to/update-docs.md).

## The family

Seven projects for [Hermes Agent](https://github.com/NousResearch/hermes-agent), one purple aesthetic.

| Project | What it does |
|---|---|
| [Kanban Graph](https://github.com/Senci/hermes-kanban-graph) | Live dependency graph of your kanban boards |
| [Logbuch](https://github.com/Senci/hermes-logbuch) | Your sessions, ranked by value, with a weekly digest |
| **Mergeable** (you are here) | GitLab merge requests and Renovate audits |
| [Lavish Status](https://github.com/Senci/hermes-lavish-status) | Status bar badge for reviews that wait on you |
| [Epeios](https://github.com/Senci/hermes-epeios) | Turns ideas into tested Svelte apps |
| [Pyrakmon](https://github.com/Senci/pyrakmon) | SVG drawing and laser preparation |
| [Hygieia](https://github.com/Senci/hygieia) | Audits and trims a Hermes setup |

## Star history

One chart for the whole family. A star moves the line.

<a href="https://star-history.com/#Senci/hermes-kanban-graph&Senci/hermes-logbuch&Senci/hermes-mergeable&Senci/hermes-lavish-status&Senci/hermes-epeios&Senci/pyrakmon&Senci/hygieia&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Senci/hermes-kanban-graph,Senci/hermes-logbuch,Senci/hermes-mergeable,Senci/hermes-lavish-status,Senci/hermes-epeios,Senci/pyrakmon,Senci/hygieia&type=Date&theme=dark">
    <img alt="Star history of the seven projects" src="https://api.star-history.com/svg?repos=Senci/hermes-kanban-graph,Senci/hermes-logbuch,Senci/hermes-mergeable,Senci/hermes-lavish-status,Senci/hermes-epeios,Senci/pyrakmon,Senci/hygieia&type=Date">
  </picture>
</a>

## License

[MIT](LICENSE).
