// What a mod tells the app about itself. Each room of Margin Ant (Calendar, Focus, CRM...) is a mod:
// one small `*.mod.ts` file beside its code, listed once in `registry.ts`. Everything else in the app
// (room menu, navigation, settings, command palette, windows) reads from that list.
import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import type { AiBridge } from "../agent/AgentRoom";

/** What every mod's room is given. A room may ignore what it does not need. */
export type ModRoomProps = {
  rooms: readonly string[];
  onNavigate: (room: string, direction: number) => void;
  ai?: AiBridge;
};

export interface ModManifest {
  /** Short lowercase name. It is also where the mod's saved data is kept, so never change it. */
  id: string;
  name: string;
  /** The room-menu lettering: plain part, then the part shown in italics. */
  wordmark?: readonly [string, string];
  icon: LucideIcon;
  /** One sentence for Settings, Mods. */
  about: string;
  /** Extra words the command palette matches. */
  keywords: string;
  /** Place in the room menu, lowest first. */
  order: number;
  /** Whether the mod is on before the person chooses. */
  defaultOn: boolean;
  /** Loads the room. Only called when the room is opened, so mods cost nothing until used. */
  load: () => Promise<ComponentType<ModRoomProps>>;
  /** Drawn inside the Spaces library page rather than on its own (the Reading Room). */
  inLibrary?: boolean;
}

export const defineMod = (mod: ModManifest): ModManifest => mod;
