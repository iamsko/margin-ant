import { Component, lazy, Suspense, useEffect, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import { modById } from "./registry";
import type { ModRoomProps } from "./defineMod";
import { UPDATED } from "./looseMods";

const loaded = new Map<string, LazyExoticComponent<ComponentType<ModRoomProps>>>();

function roomFor(id: string) {
  const mod = modById(id);
  if (!mod) return null;
  let Room = loaded.get(id);
  if (!Room) {
    Room = lazy(() => mod.load().then(component => ({ default: component })));
    loaded.set(id, Room);
  }
  return Room;
}

/** Draws a mod's room. A mod that fails shows a short message; the rest of the app keeps working. */
export function ModRoom({ id, fallback = null, ...props }: ModRoomProps & { id: string; fallback?: ReactNode }) {
  // A loose-file mod that was rebuilt is drawn again with its new code, in place.
  const [round, setRound] = useState(0);
  useEffect(() => {
    const swap = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) return;
      loaded.delete(id);
      setRound(r => r + 1);
    };
    window.addEventListener(UPDATED, swap);
    return () => window.removeEventListener(UPDATED, swap);
  }, [id]);
  const Room = roomFor(id);
  if (!Room) return null;
  return <ModGuard key={`${id}:${round}`} name={modById(id)!.name}>
    <Suspense fallback={fallback}><Room {...props} /></Suspense>
  </ModGuard>;
}

class ModGuard extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error("Mod failed:", this.props.name, error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="mod-failed" role="alert">
      <p><b>{this.props.name} couldn’t open.</b> Your other rooms and notes are fine.</p>
      <button type="button" className="btn-secondary" onClick={() => this.setState({ failed: false })}>Try again</button>
    </div>;
  }
}
