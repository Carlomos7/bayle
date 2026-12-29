/**
 * About and Updates. The build's facts (version, update channel, data folder, platform) come from Rust (app_info), the
 * me3 version from the engine (settings_me3), and the update check from Rust's signed-manifest check. Both Rust
 * answers work while the engine is down. Installing is `gateway.app.installUpdate` (EngineScreens, Updates dialog).
 *
 * In the browser preview there is no Rust, so the
 * version is the engine's and the data folder is empty.
 */
import type { BayleApi } from '../../BayleApi';
import type { AppInfo, GameTool } from '../../types';
import type { components } from '../engine.gen';
import type { Gateway } from '../hub';
import { OPERATIONS } from '../protocol';
import { runJob } from './modsCommon';

const OP = { me3: 'settings_me3', me3Update: 'settings_me3_update', updateMe3: 'settings_update_me3', gameFolder: 'games_folder' } as const;

/** games_folder's problem codes (modules/games/game_folder.py). */
const TOOL_PROBLEMS: Record<string, string> = {
  reshade_proxy_with_gpc: 'ReShade and GPC-Upscaler both start on their own here and can clash. Run the GPC-Upscaler setup again and let it load ReShade.',
  reshade_off_in_gpc: 'ReShade is here, but GPC-Upscaler is set not to load it.',
  reshade_nothing_loads_it: 'Nothing in this folder starts ReShade, so it will not show up in game.',
  reshade_missing_for_gpc: "GPC-Upscaler is set to load ReShade, but ReShade64.dll isn't here.",
  erss_loader_missing: "ERSS's files are here, but nothing in this folder starts it.",
  two_upscalers: 'ERSS and GPC-Upscaler are both here. Only one upscaler can run at a time.',
};

const PLATFORMS: Record<string, string> = { windows: 'Windows', linux: 'Linux', macos: 'macOS' };

export function appInfoApi(gateway: Gateway): Partial<BayleApi> {
  const info = async (): Promise<AppInfo> => {
    const [shell, me3, health] = await Promise.all([
      gateway.app?.info?.(),
      gateway.call<components['schemas']['Me3Version']>(OP.me3).catch(() => ({ version: null })),
      gateway.app?.info ? undefined : gateway.call<{ app_version: string }>(OPERATIONS.health).catch(() => undefined),
    ]);
    const st = gateway.current();
    return {
      version: shell?.version ?? health?.app_version ?? '',
      engine: st?.engineVersion ? `${st.engineVersion}, contract ${st.contract}` : undefined,
      me3Version: me3.version ?? '',
      platform: shell ? (PLATFORMS[shell.platform] ?? shell.platform) : 'Browser',
      dataFolder: shell?.dataFolder ?? '',
    };
  };

  return {
    getAppInfo: info,

    async getMe3Update() {
      const { version, ...rest } = await gateway.call<components['schemas']['Me3Update']>(OP.me3Update);
      return { installed: version, ...rest };
    },

    async updateMe3() {
      await runJob(gateway, OP.updateMe3, {}, 'profile');
      return { message: "me3's installer is open", detail: 'Follow it to finish the update.' };
    },

    async getGameFolder() {
      const f = await gateway.call<components['schemas']['GameFolder']>(OP.gameFolder);
      return {
        folder: f.folder,
        tools: f.tools.map((t): GameTool => ({
          key: t.key, name: t.name, version: t.version, files: t.files,
          problems: t.problems.map((p) => TOOL_PROBLEMS[p] ?? p),
          ...(t.last_loaded ? { lastLoaded: new Date(t.last_loaded * 1000) } : {}),
        })),
      };
    },

    async checkForUpdates() {
      const [base, found, shell] = await Promise.all([info(), gateway.app?.checkUpdate(), gateway.app?.info?.()]);
      return found ? { ...base, update: { version: found.version, channel: shell?.channel ?? '' } } : base;
    },
  };
}
