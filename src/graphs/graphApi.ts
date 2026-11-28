import { invoke } from "@tauri-apps/api/core";
import { emptyGraph, type GraphDocument } from "./GraphCanvas";

export interface GraphSummary {
  id: string;
  folderId: string;
  spaceId: string;
  title: string;
  updatedAt: string;
  revision: number;
  nodeCount: number;
  edgeCount: number;
}

export interface GraphRecord extends GraphSummary {
  document: GraphDocument;
}

export function listGraphs(folderId: string | null, spaceId: string | null = null) {
  return invoke<GraphSummary[]>("list_graphs", { folderId, spaceId });
}

export function createGraph(folderId: string, title = "Untitled graph", document = emptyGraph()) {
  return invoke<GraphRecord>("create_graph", { folderId, title, document });
}

export function getGraph(id: string) {
  return invoke<GraphRecord>("get_graph", { id });
}

export function saveGraph(id: string, revision: number, document: GraphDocument): Promise<GraphRecord>;
export function saveGraph(id: string, revision: number, title: string, document: GraphDocument): Promise<GraphRecord>;
export function saveGraph(id: string, revision: number, content: GraphDocument | string, document?: GraphDocument) {
  if (typeof content === "string") {
    return invoke<GraphRecord>("save_graph", { id, revision, title: content, document });
  }
  return invoke<GraphRecord>("save_graph", { id, revision, document: content });
}

export function renameGraph(id: string, title: string, revision: number): Promise<GraphSummary> {
  return invoke<GraphRecord>("save_graph", { id, revision, title });
}

export function deleteGraph(id: string, revision: number) {
  return invoke<void>("delete_graph", { id, revision });
}
