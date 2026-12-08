// The frame every small room shares: the room name, a place for a control or two, and the page.
import type { ReactNode } from "react";
import { LibraryRoomSwitch, type LibraryRoom } from "../components/LibraryRoomSwitch";
import type { Toast } from "./modStore";
import "./mods.css";

export type RoomProps = { rooms: readonly LibraryRoom[]; onNavigate: (room: LibraryRoom, direction: number) => void };

export function ModShell({ room, rooms, onNavigate, flush, error, toast, right, loading, wide, bleed, children }: RoomProps & {
  room: LibraryRoom; flush: () => Promise<boolean>; error: string; toast: Toast | null; right?: ReactNode; loading: boolean; wide?: boolean; /** Fills the whole window, under the top bar. */ bleed?: boolean; children: ReactNode;
}) {
  return (
    <main className="mod-room" data-library-room={room}>
      <header className="mod-top">
        <LibraryRoomSwitch room={room} rooms={rooms} onSelect={async (next, direction) => { if (await flush()) onNavigate(next, direction); }} />
        <div className="mod-right">{right}</div>
      </header>
      {error && <p className="mod-error" role="alert">{error}</p>}
      {loading ? (!error && <p className="mod-loading">Opening…</p>) : bleed ? <div className="mod-bleed">{children}</div> : <div className="mod-scroll"><div className="mod-page" data-wide={wide || undefined}>{children}</div></div>}
      {toast && <div className="mod-toast" role="status"><span>{toast.text}</span><button type="button" onClick={toast.undo}>Undo</button></div>}
    </main>
  );
}
