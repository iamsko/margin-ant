import { useState, type CSSProperties, type MouseEvent } from "react";
import { ArrowDownToLine, FolderInput, FolderOpen, Layers, Maximize2, Minimize2, Pencil, Plus, Trash2, Ungroup } from "lucide-react";
import { flatOrder, gridItems, type GridItem } from "../lib/spaceGroups";
import { zoomBetween } from "../lib/spaceZoom";
import type { Folder, ImportedMedia, Space, SpaceStack } from "../types";
import { PopupMenu, type MenuItem } from "./PopupMenu";
import { SpaceArt } from "./SpaceArt";
import { StackDialog } from "./StackDialog";
import { useCoverDrop } from "./useCoverDrop";
import { useGridDrag } from "./useGridDrag";
import { useTileColumns } from "./useTileColumns";

/** What can be done to spaces from their squares. */
export interface SpaceActions {
  /** Resolves once the space's notes are on screen. */
  onOpenSpace: (spaceId: string) => void | Promise<void>;
  onOpenCreateSpace: () => void;
  onEditSpace: (space: Space) => void;
  onExportSpaceZip: (space: Space) => void;
  onRequestDeleteSpace: (space: Space) => void;
  /** Must update the order of the spaces before it returns. */
  onReorderSpaces: (ids: string[]) => void;
  onStackSpaces: (onto: string, moving: string) => void;
  onUnstackSpace: (spaceId: string) => void;
  onDissolveStack: (stackId: string) => void;
  onRenameStack: (stackId: string, name: string) => void;
  onSetSpaceBig: (space: Space, big: boolean) => void;
  onQuickCover: (space: Space, cover: ImportedMedia) => Promise<void>;
  onError: (message: string) => void;
}

interface Props extends SpaceActions {
  spaces: Space[];
  stacks: SpaceStack[];
  folders: Folder[];
  activeSpaceId: string | null;
  /** Spaces matching a search, or null when nothing is being searched for. */
  matches: Space[] | null;
  playing: boolean;
}

type MenuAt = { x: number; y: number; host: Element; key: string; member?: Space };

const notes = (count: number) => `${count} ${count === 1 ? "note" : "notes"}`;

/** The squares: spaces, stacks of spaces, and the square that makes a new one. */
export function SpacesGrid(props: Props) {
  const { spaces, stacks, folders, activeSpaceId, matches, playing } = props;
  // A search shows each matching space by itself, stacked or not.
  const items: GridItem<Space>[] = matches
    ? matches.map((space) => ({ kind: "space", key: space.id, space }))
    : gridItems(spaces, stacks);
  const byKey = new Map(items.map((item) => [item.key, item]));
  const nameOf = (item: GridItem<Space> | undefined) => (!item ? "Space" : item.kind === "space" ? item.space.name : item.stack.name);

  const drag = useGridDrag({
    keys: items.map((item) => item.key),
    onReorder: (keys) => props.onReorderSpaces(flatOrder(keys, items)),
    canMerge: (_, moving) => byKey.get(moving)?.kind === "space",
    onMerge: (onto, moving) => {
      const target = byKey.get(onto);
      if (target) props.onStackSpaces(target.kind === "space" ? target.space.id : target.spaces[0].id, moving);
    },
    // A filtered grid has gaps in it, so it cannot be rearranged.
    enabled: !matches,
    name: (key) => nameOf(byKey.get(key)),
  });
  const columns = useTileColumns(drag.grid);
  const { busyId, dropId } = useCoverDrop(drag.grid, { spaces, onCover: props.onQuickCover, onError: props.onError });
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [openStack, setOpenStack] = useState<string | null>(null);
  const stack = items.find((item) => item.kind === "stack" && item.stack.id === openStack);

  const open = (space: Space, art: HTMLElement | null) => {
    setOpenStack(null);
    void zoomBetween(art, () => props.onOpenSpace(space.id), () => document.querySelector<HTMLElement>(".app-shell"));
  };

  const showMenu = (event: MouseEvent<HTMLElement>, key: string, member?: Space) => {
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    // The Menu key gives no pointer position.
    const keyboard = event.clientX === 0 && event.clientY === 0;
    setMenu({
      x: keyboard ? box.left + 16 : event.clientX,
      y: keyboard ? box.top + 16 : event.clientY,
      host: event.currentTarget.closest("dialog") ?? event.currentTarget.closest(".spaces-library") ?? document.body,
      key,
      member,
    });
  };

  const spaceChoices = (space: Space, member: boolean): MenuItem[] => {
    const at = items.findIndex((item) => item.key === space.id);
    const before = !member && !matches && at > 0 ? items[at - 1] : null;
    const choices: (MenuItem | false)[] = [
      { label: "Open", icon: <FolderOpen />, testId: "menu-open", onSelect: () => open(space, null) },
      { label: "Edit name and cover", icon: <Pencil />, testId: "menu-edit", onSelect: () => props.onEditSpace(space) },
      !member && {
        label: space.big ? "Make smaller" : "Make bigger", icon: space.big ? <Minimize2 /> : <Maximize2 />, testId: "menu-size",
        onSelect: () => props.onSetSpaceBig(space, !space.big),
      },
      !!before && {
        label: `Stack with “${nameOf(before)}”`, icon: <Layers />, testId: "menu-stack",
        onSelect: () => props.onStackSpaces(before.kind === "space" ? before.space.id : before.spaces[0].id, space.id),
      },
      member && { label: "Take out of stack", icon: <FolderInput />, testId: "menu-unstack", onSelect: () => props.onUnstackSpace(space.id) },
      { label: "Export space", icon: <ArrowDownToLine />, testId: "menu-export", onSelect: () => props.onExportSpaceZip(space) },
      { label: "Delete space", icon: <Trash2 />, danger: true, testId: "menu-delete", onSelect: () => props.onRequestDeleteSpace(space) },
    ];
    return choices.filter((choice): choice is MenuItem => choice !== false);
  };

  const menuChoices = (): MenuItem[] => {
    if (!menu) return [];
    if (menu.member) return spaceChoices(menu.member, true);
    const item = byKey.get(menu.key);
    if (!item) return [];
    if (item.kind === "space") return spaceChoices(item.space, false);
    return [
      { label: "Open", icon: <FolderOpen />, testId: "menu-open", onSelect: () => setOpenStack(item.stack.id) },
      { label: "Take all out", icon: <Ungroup />, testId: "menu-dissolve", onSelect: () => props.onDissolveStack(item.stack.id) },
    ];
  };

  const countIn = (space: Space) => folders.reduce((total, folder) => total + (folder.space_id === space.id ? folder.note_count : 0), 0);
  const found = (space: Space) => (matches ? folders.filter((folder) => folder.space_id === space.id).map((folder) => folder.name) : []);

  return (
    <>
      <p className="visually-hidden" id="space-move-help">
        Drag a space to move it, or onto the middle of another to stack them. Alt and an arrow key also move it. Right-click for more.
      </p>
      <p className="visually-hidden" role="status" data-testid="spaces-announcement">{drag.announcement}</p>
      <div className="space-grid" ref={drag.gridRef} data-columns={columns ?? undefined} style={columns ? ({ "--columns": columns } as CSSProperties) : undefined}>
        {drag.order.flatMap((key) => byKey.get(key) ?? []).map((item) => {
          const merge = drag.mergeKey === item.key || undefined;
          if (item.kind === "stack") {
            const held = item.spaces.length;
            return (
              <article
                key={item.key}
                className="space-tile is-stack"
                data-drag-key={item.key}
                data-merge={merge}
                data-current={item.spaces.some((space) => space.id === activeSpaceId)}
                data-testid={`stack-card-${item.stack.id}`}
                onContextMenu={(event) => showMenu(event, item.key)}
              >
                <button
                  type="button"
                  className="space-tile-open"
                  onClick={() => setOpenStack(item.stack.id)}
                  aria-label={`Open the stack ${item.stack.name}, ${held} spaces`}
                  aria-describedby="space-move-help"
                  title={`${item.stack.name} · ${held} spaces`}
                >
                  <span className="space-tile-art space-tile-mosaic" aria-hidden="true">
                    {item.spaces.slice(0, 4).map((space) => (
                      <span key={space.id} className="space-tile-piece"><SpaceArt space={space} playing={playing} /></span>
                    ))}
                  </span>
                  <strong dir="auto">{item.stack.name}</strong>
                </button>
              </article>
            );
          }
          const { space } = item;
          const current = space.id === activeSpaceId;
          const holds = notes(countIn(space));
          const folderNames = found(space);
          return (
            <article
              key={item.key}
              className="space-tile"
              data-drag-key={item.key}
              data-space-id={space.id}
              data-current={current}
              data-big={(space.big && !matches) || undefined}
              data-merge={merge}
              data-drop={dropId === space.id || undefined}
              data-testid={`space-card-${space.id}`}
              onContextMenu={(event) => showMenu(event, item.key)}
            >
              <button
                type="button"
                className="space-tile-open"
                onClick={(event) => open(space, event.currentTarget.querySelector<HTMLElement>(".space-tile-art"))}
                data-testid={`space-card-open-${space.id}`}
                aria-label={`Open ${space.name}, ${holds}${current ? ", open now" : ""}`}
                aria-describedby="space-move-help"
                aria-haspopup="menu"
                title={`${space.name} · ${holds}. Right-click for more.`}
              >
                <span className="space-tile-art" aria-hidden="true">
                  <SpaceArt space={space} playing={playing} />
                  {busyId === space.id && <span className="space-tile-veil">Adding…</span>}
                  {dropId === space.id && <span className="space-tile-veil">Drop to set the cover</span>}
                </span>
                <strong dir="auto">{space.name}</strong>
                {folderNames.length > 0 && <span className="space-tile-found" dir="auto">{folderNames.slice(0, 3).join(" · ")}</span>}
              </button>
            </article>
          );
        })}
        {!matches && (
          <button type="button" className="space-tile-new" onClick={props.onOpenCreateSpace} data-testid="space-tile-new">
            <Plus size={26} aria-hidden="true" />
            <span>New space</span>
          </button>
        )}
      </div>

      {stack?.kind === "stack" && (
        <StackDialog
          name={stack.stack.name}
          spaces={stack.spaces}
          playing={playing}
          onRename={(name) => props.onRenameStack(stack.stack.id, name)}
          onOpen={open}
          onMenu={(space, event) => showMenu(event, stack.key, space)}
          onTakeOut={(space) => props.onUnstackSpace(space.id)}
          onClose={() => setOpenStack(null)}
        />
      )}
      {menu && menuChoices().length > 0 && (
        <PopupMenu at={menu} host={menu.host} label={`Choices for ${menu.member?.name ?? nameOf(byKey.get(menu.key))}`} items={menuChoices()} onClose={() => setMenu(null)} />
      )}
    </>
  );
}
