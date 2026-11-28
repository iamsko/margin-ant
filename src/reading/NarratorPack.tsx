import { open } from "@tauri-apps/plugin-dialog";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

interface Status { supported: boolean; installed: boolean; voices: {id:string; name:string; lang:string}[] }
interface Download { stage: string; received: number; total: number }

const status = () => invoke<Status>("narrator_pack_status");

export async function listNarratorVoices() {
  if (!isTauri()) return [];
  const pack=await status();
  return pack.installed ? pack.voices : [];

}

export function NarratorPackButton({onInstalled}: {onInstalled: () => void}) {
  const [pack, setPack] = useState<Status | null>(null);
  const [progress, setProgress] = useState<Download | null>(null);
  const [error, setError] = useState("");
  const active = useRef(false);
  const completion = useRef(onInstalled);
  completion.current = onInstalled;
  useEffect(() => {
    active.current = true;
    if (isTauri()) void status().then(value => {
      if (!active.current) return;
      setPack(value);
      if (value.installed) completion.current();
    }).catch(() => {});
    return () => { active.current = false; };
  }, []);
  if (!pack?.supported || pack.installed) return null;
  async function install(source: string | null = null) {
    if (progress) return;
    setError(""); setProgress({stage:source ? "Checking local pack" : "Connecting",received:0,total:0});
    const channel = new Channel<Download>();
    channel.onmessage = value => { if (active.current) setProgress(value); };
    try {
      await invoke("install_narrator_pack", { progress: channel, source });
      if (active.current) { setPack(await status()); completion.current(); }
    } catch (reason) { if (active.current) setError(String(reason)); }
    finally { if (active.current) setProgress(null); }
  }
  return <details open className="narrator-pack"><summary>KittenTTS 2 Nano</summary>
    <p>English audiobook voices for CPU playback. The 17 MB model shares one runtime and pronunciation dictionary across all narrators. Listen offline after setup.</p>
    <button type="button" data-testid="install-narrator-pack" disabled={!!progress} onClick={() => void install()}>
      {progress ? progress.stage + "…" : "Download voices"}
    </button>
    <button type="button" disabled={!!progress} onClick={async () => {
      try {
        const path = await open({multiple:false, directory:false, title:"Choose an English voice pack", filters:[{name:"Folio English voices",extensions:["foliovoice"]}]});
        if(typeof path === "string") await install(path);
      } catch(reason) { setError(String(reason)); }
    }}>Import voice pack</button>
    {progress && <progress aria-label={progress.stage} value={progress.total ? progress.received : undefined} max={progress.total || 1}/>}
    {error && <><p role="alert">{error}</p><p>You can also run Get-English-Voices.cmd from the release on a connected Windows PC, then import Folio-English.foliovoice here.</p></>}
  </details>;
}
