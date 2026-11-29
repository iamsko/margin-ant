// Paintings that ship with the app, ready to use as covers.
// All are open access from The Metropolitan Museum of Art; see public/paintings/SOURCES.md.
import type { CoverFrame } from "./coverFrame";

export interface Painting {
  id: string;
  title: string;
  artist: string;
  /** Which part shows in a square cover when the painting is first chosen. */
  frame: CoverFrame;
}

const looking = (x: number, y = 50): CoverFrame => ({ x, y, zoom: 1 });

export const PAINTINGS: readonly Painting[] = [
  { id: "great-wave", title: "The Great Wave", artist: "Katsushika Hokusai", frame: looking(30) },
  { id: "irises", title: "Irises", artist: "Vincent van Gogh", frame: looking(50) },
  { id: "wheat-field", title: "Wheat Field with Cypresses", artist: "Vincent van Gogh", frame: looking(90) },
  { id: "apples-and-primroses", title: "Still Life with Apples and a Pot of Primroses", artist: "Paul Cézanne", frame: looking(62) },
  { id: "harvesters", title: "The Harvesters", artist: "Pieter Bruegel the Elder", frame: looking(75) },
  { id: "heart-of-the-andes", title: "Heart of the Andes", artist: "Frederic Edwin Church", frame: looking(60) },
  { id: "northeaster", title: "Northeaster", artist: "Winslow Homer", frame: looking(30) },
  { id: "dance-class", title: "The Dance Class", artist: "Edgar Degas", frame: looking(50, 62) },
  { id: "circus-sideshow", title: "Circus Sideshow", artist: "Georges Seurat", frame: looking(55) },
  { id: "whalers", title: "Whalers", artist: "J. M. W. Turner", frame: looking(35) },
];

export const paintingPreview = (painting: Painting) => `/paintings/thumbs/${painting.id}.jpg`;

/** The painting as a file, so it becomes a cover the same way a pasted picture does. */
export async function readPainting(
  painting: Painting,
  get: (address: string) => Promise<Response> = (address) => fetch(address),
): Promise<File> {
  const reply = await get(`/paintings/full/${painting.id}.jpg`);
  if (!reply.ok) throw new Error("That painting could not be opened. Please try again.");
  return new File([await reply.arrayBuffer()], `${painting.id}.jpg`, { type: "image/jpeg" });
}
