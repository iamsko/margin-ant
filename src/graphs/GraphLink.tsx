import { useState } from "react";
import { ArrowUpRight, Globe2 } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { fetchLinkMetadata, openExternalUrl } from "../lib/api";
import "./graphLink.css";

export type LinkDetails={title?:string; description?:string; image?:string};
export function webAddress(raw:string):URL|null {
  const rawText=raw.trim();
  const text=/^www\.[a-z0-9-]+\./i.test(rawText) ? "https://"+rawText : rawText;
  if(!/^https?:\/\//i.test(text) || /\s/.test(text))return null;
  try {
    const parsed=new URL(text);
    return parsed.hostname && !parsed.username && !parsed.password ? parsed : null;
  } catch {return null;}
}
function displayName(url:URL) {
  const segment=url.pathname.split("/").filter(Boolean).pop();
  if(!segment || /^(?:watch|index\.(?:html?|php))$/i.test(segment)) return url.hostname.replace(/^www\./,"");
  let name=segment;
  try { name=decodeURIComponent(name); } catch { /* Keep the original segment. */ }
  return name.replace(/[-_]+/g," ").replace(/\.(?:html?|aspx)$/i,"").trim() || url.hostname;
}
function videoImage(url:URL) {
  const host=url.hostname.replace(/^(www\.|m\.)/,"");
  const id=host==="youtu.be"?url.pathname.slice(1):host==="youtube.com"
    ?url.searchParams.get("v")||url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)?.[1]:null;
  return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : undefined;
}
export async function linkDetails(url:URL):Promise<LinkDetails|undefined> {
  if(!isTauri())return;
  const meta=await fetchLinkMetadata(url.href);
  const host=url.hostname.replace(/^www\./,"");
  return {
    title:meta.title && meta.title!==host ? meta.title.slice(0,240) : undefined,
    description:meta.description?.slice(0,420) || undefined,
    image:meta.image_url ? webAddress(meta.image_url)?.href : undefined,
  };
}
export async function openGraphLink(url:string) {
  const address=webAddress(url);
  if(!address)throw Error("This web address is invalid.");
  if(isTauri())await openExternalUrl(address.href);
  else window.open(address.href,"_blank","noopener,noreferrer");
}
export function GraphLinkCard({url,title,details}:{url:string;title:string;details?:LinkDetails}) {
  const parsed=webAddress(url);
  const [failed,setFailed]=useState("");
  if(!parsed)return <div className="gc-webcard">Invalid web address</div>;
  const image=(details?.image && webAddress(details.image)?.href) || videoImage(parsed);
  const path=parsed.pathname.replace(/\/$/,"");
  return <article className="gc-webcard">
    {image && image!==failed && <img className="gc-webcard-cover" src={image} alt="" draggable={false} referrerPolicy="no-referrer" onError={()=>setFailed(image)}/>}
    <div className="gc-webcard-body">
      <span className="gc-webcard-host"><Globe2 size={14}/>{parsed.hostname.replace(/^www\./,"")}<ArrowUpRight size={15}/></span>
      <strong>{title || details?.title || displayName(parsed)}</strong>
      {(details?.description || path) && <small>{details?.description || path}</small>}
    </div>
  </article>;
}
export function GraphLinkFields({url,title,onApply,onOpen}:{
  url:string;title:string;onApply:(url:string,title:string)=>void;onOpen:()=>void;
}) {
  const [address,setAddress]=useState(url),[label,setLabel]=useState(title),[error,setError]=useState("");
  const dirty=address!==url || label!==title;
  return <form className="gc-link-fields" onSubmit={e=>{
    e.preventDefault();
    const parsed=webAddress(address);
    if(!parsed){setError("Enter a complete http or https address.");return;}
    setError("");setAddress(parsed.href);setLabel(label.trim());onApply(parsed.href,label.trim());
  }}>
    <label>Web address<input aria-label="Link URL" value={address} onChange={e=>{setError("");setAddress(e.target.value);}}/></label>
    <label>Display title<input aria-label="Link title" placeholder="Use page title" value={label} onChange={e=>setLabel(e.target.value)}/></label>
    {error && <small role="alert">{error}</small>}
    {dirty && <button type="submit">Save changes</button>}
    <button type="button" onClick={onOpen}><ArrowUpRight size={15}/>Open link</button>
  </form>;
}
