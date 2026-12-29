/** Plain names for settings: a mod's own key in readable words, and Seamless Co-op's settings in full sentences. */
const KEEP: Record<string, string> = { hud: 'HUD', fps: 'FPS', ui: 'UI', dlss: 'DLSS', npc: 'NPC', id: 'ID', hdr: 'HDR', dll: 'DLL', x: 'X', y: 'Y', z: 'Z', ms: 'ms' };

/** "SprintSpeedPreset" and "sprint_speed_preset" both read "Sprint speed preset". */
export function plainName(key: string): string {
  const words = key.replace(/[_\-\s]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim().split(' ')
    .map((w) => KEEP[w.toLowerCase()] ?? w.toLowerCase());
  const s = words.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A section's path in words: "window.deep" is "Window › Deep", "[[builds]] #1" is "Builds · 1". */
export function sectionName(path: string): string {
  const m = /^\[\[(.+?)\]\]\s*#(\d+)(?:\.(.+))?$/.exec(path.trim());
  if (m) return `${plainName(m[1]!)} · ${m[2]}${m[3] ? ` › ${sectionName(m[3])}` : ''}`;
  return path.split('.').map(plainName).join(' › ');
}

export interface Words { label: string; help: string; options?: Record<string, string> }

export const COOP_SECTIONS: Record<string, string> = { GAMEPLAY: 'Gameplay', SCALING: 'Difficulty scaling', PASSWORD: 'Password', SAVE: 'Save file', LANGUAGE: 'Language' };

export const COOP: Record<string, Words> = {
  cooppassword: { label: 'Password', help: 'Friends type the same password to join your session.' },
  allow_invaders: { label: 'Invaders', help: 'Other players can invade your session and try to kill you and your party. Turn it off if you only want people you invited.' },
  death_debuffs: { label: 'Death debuffs', help: 'Dying gives you Rot Essence. It lasts until you sit at a Site of Grace.' },
  allow_summons: { label: 'Spirit summons', help: 'Spirit ashes work in a co-op session the way they do when you play alone.' },
  overhead_player_display: { label: 'Nameplates', help: 'What appears over other players.', options: { 0: 'Name', 1: 'Hidden', 2: 'Ping', 3: 'Level', 4: 'Deaths', 5: 'Level and ping' } },
  skip_splash_screens: { label: 'Skip intro logos', help: 'Go straight to the menu when the game starts.' },
  append_steam_id_to_players: { label: 'Steam ID on nameplates', help: "Adds each player's Steam ID to their nameplate. Useful if you need to report or block someone.", options: { 0: 'Off', 1: 'On' } },
  always_spectate_on_death: { label: 'Spectate after death', help: 'What you watch after you die.', options: { 0: 'Bosses and invasions', 1: 'Until you rest' } },
  default_boot_master_volume: { label: 'Menu volume', help: 'How loud the title screen is, from 0 to 10. In-game volume is still set in the game.' },
  save_file_extension: { label: 'Save file type', help: 'Co-op keeps its own save, apart from your normal one. Change this only if you know you need another file. Letters and numbers only.' },
  mod_language_override: { label: 'Language', help: "Seamless Co-op's own text." },
};
