// Each space's strip lives in the data folder as one small file. Reads and saves run one at a time, in order,
// so a read can never see a file before an earlier save of it has landed.
import { readStore, writeStore, serial } from "../lib/store";
import { parseStrip, stripStoreName, type Strip } from "./model";

const queue = serial();

export const loadStrip = (spaceId: string): Promise<Strip> => queue(async () => parseStrip(await readStore(stripStoreName(spaceId))));

export function saveStrip(spaceId: string, strip: Strip): Promise<void> {
  return queue(() => writeStore(stripStoreName(spaceId), JSON.stringify(strip)));
}

/** Resolves once every save started so far has been written. */
export const savesDone = (): Promise<void> => queue(async () => undefined);
