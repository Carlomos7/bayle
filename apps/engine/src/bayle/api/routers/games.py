"""The games the launcher knows and which one is current, handed straight to the engine's LaunchService
(modules.launch.service). No wording here; the client words what it gets."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from bayle.api.deps import service
from bayle.api.models import NoParams, Params, Result
from bayle.modules.launch.service import LaunchService

router = APIRouter(prefix="/games", tags=["games"])
Launch = Annotated[LaunchService, Depends(service("launch"))]


class GameItem(Result):
    key: str  # me3's name for the game, also the settings key
    name: str
    ready: bool  # fully supported (the others show a placeholder)
    installed: str | None  # the game's folder, None when it is not on this PC
    current: bool
    profile: str | None  # the setup Play last used for it (a profile's `source`)
    last_run_build: str | None  # the exe's build stamp the last Play saw


class GamesPage(Result):
    games: list[GameItem]


class GameTool(Result):
    key: str  # reshade | erss | gpc
    name: str
    version: str | None
    files: list[str]
    last_loaded: float | None  # seconds since 1970, from its own log; None: it never loaded
    problems: list[str]  # reshade_proxy_with_gpc | reshade_off_in_gpc | reshade_nothing_loads_it |
    # reshade_missing_for_gpc | erss_loader_missing | two_upscalers

    on: bool
    switch: str  # what switching it changes: its loader, "gpc" (GPC-Upscaler starts it), "" (it can't be switched)
    binds: list[tuple[str, str]]  # (what it does, "ctrl+home")


class ToolCopy(Result):
    id: str
    key: str
    name: str
    made: float  # seconds since 1970
    why: str  # copy | install | restore
    files: int


class GameFolder(Result):
    folder: str
    tools: list[GameTool]
    copies: list[ToolCopy]  # newest first


@router.get("/folder", name="games_folder")
def folder(s: Launch, _q: Annotated[NoParams, Query()]) -> GameFolder:
    """ReShade and the upscalers in the current game's folder; reads only. Errors: no_game, not_installed."""
    path, tools = s.game_folder()
    return GameFolder(
        folder=path,
        tools=[
            GameTool(**{**vars(t), "files": list(t.files), "problems": list(t.problems), "binds": list(t.binds)})
            for t in tools
        ],
        copies=[ToolCopy(**vars(c)) for c in s.tool_copies()],
    )


class ToolRef(Params):
    key: str  # reshade | erss | gpc


class SwitchTool(ToolRef):
    on: bool


class CopyRef(Params):
    id: str


class ToolSource(Params):
    source: str  # an archive, a folder, or the tool's own installer (.exe) the player picked


class ToolInstalled(Result):
    name: str
    kept: list[str]  # the player's settings files, left as they were
    setup: bool  # its own installer was opened; the player follows it


@router.post("/tool_switch", name="games_tool_switch")
def tool_switch(s: Launch, p: SwitchTool) -> GameFolder:
    """Errors: not_found, cannot_switch, name_taken, write_failed, busy, not_installed."""
    s.switch_tool(p.key, p.on)
    return folder(s, NoParams())


@router.post("/tool_copy", name="games_tool_copy")
def tool_copy(s: Launch, p: ToolRef) -> GameFolder:
    """Keep a copy of the tool's files in Bayle's data folder."""
    s.copy_tool(p.key)
    return folder(s, NoParams())


@router.post("/tool_restore", name="games_tool_restore")
def tool_restore(s: Launch, p: CopyRef) -> GameFolder:
    """Put a copy back; what is there now is copied first. Errors: not_found, copy_damaged, write_failed, busy."""
    s.restore_tool(p.id)
    return folder(s, NoParams())


@router.post("/tool_install", name="games_tool_install")
def tool_install(s: Launch, p: ToolSource) -> ToolInstalled:
    """Errors: not_found, not_a_tool, touches_game, name_taken, install_failed, write_failed, busy."""
    return ToolInstalled(**s.install_tool(p.source))


class SelectGameParams(Params):
    key: str  # a game's key


@router.get("", name="games")
def games(s: Launch, _q: Annotated[NoParams, Query()]) -> GamesPage:
    return GamesPage(games=[GameItem(**vars(g)) for g in s.games()])


@router.post("/select", name="games_select")
def select(s: Launch, p: SelectGameParams) -> GamesPage:
    """Make the game current (and the one the next start opens on). Errors: unknown_game, busy."""
    return GamesPage(games=[GameItem(**vars(g)) for g in s.select_game(p.key)])
