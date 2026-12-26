import type { Change, DocumentStatus, History, Kind, Snapshot } from "./sidekickModel";

type PageApi = { request: (method: string, args: Record<string, unknown>) => Promise<unknown> };
type PageWindow = Window & { wordcraft?: PageApi; pdfcraft?: PageApi };
type Result = Partial<Snapshot> & { error?: string };

const unavailable = () => new Error("The editor is still opening. Please try again.");
const switched = () => new Error("The active file changed. Ask again in the intended document.");

// One per live editor, including while its iframe is parked. Keep prompts and
// replies in memory, separated by the editor's file identity, never by filename.
export class DocumentBridge {
  readonly kind: Kind;
  private readonly frame: HTMLIFrameElement;
  private readonly conversations = new Map<string, History>();
  open = false;
  tab: "ask" | "board" | "books" = "ask";

  constructor(kind: Kind, frame: HTMLIFrameElement) {
    this.kind = kind;
    this.frame = frame;
  }

  history(docId: string) {
    const previous = this.conversations.get(docId);
    if (previous) return previous;
    const history: History = { lines: [], draft: "" };
    this.conversations.set(docId, history);
    return history;
  }

  private async request(method: "sidekick.read" | "sidekick.apply", args: Record<string, unknown>) {
    const win = this.frame.contentWindow as PageWindow | null;
    if (!win || !this.frame.isConnected || win.location.origin !== location.origin) throw unavailable();
    const api = this.kind === "writer" ? win.wordcraft : win.pdfcraft;
    if (!api?.request) throw unavailable();
    let timer: number | undefined;
    try {
      const response = await Promise.race([
        api.request(method, args),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error("The editor took too long. Check your file before retrying.")), 30_000);
        }),
      ]) as Result;
      if (!response || typeof response !== "object") throw unavailable();
      if (response.error) throw new Error(response.error);
      return response;
    } catch (error) {
      // Errors created by an iframe belong to its realm.
      throw new Error(String((error as { message?: string })?.message ?? error));
    } finally {
      window.clearTimeout(timer);
    }
  }

  async status(): Promise<DocumentStatus> {
    const { docId, title, page, pages } = await this.request("sidekick.read", { op: "status" });
    if (typeof docId !== "string") throw unavailable();
    return { docId, title: title || "", page, pages };
  }

  async read(expected: string, page?: number): Promise<Snapshot> {
    if (!expected) throw new Error(this.kind === "pdf" ? "Open or create a PDF first." : "Open a document first.");
    const data = await this.request("sidekick.read", this.kind === "pdf" && page ? { op: "read", page } : { op: "read" });
    if (data.docId !== expected) throw switched();
    if (page && data.page !== page) throw new Error("The active page changed. Try again on the intended page.");
    if (!data.token || typeof data.text !== "string") throw unavailable();
    return { ...data, docId: expected, title: data.title || "", token: data.token, text: data.text };
  }

  async apply(docId: string, token: string, change: Change | { op: "undo" }) {
    if (!docId || !token) throw switched();
    const next = await this.request("sidekick.apply", { ...change, token });
    if (next.docId !== undefined && next.docId !== docId) throw switched();
    if (!next.token) throw new Error("Check the editor for the result before making another change.");
    return next.token;
  }
}
