// One archive client per extension page, so a page never competes with itself for the exclusive store.
import { createBrowserArchiveClient, type ArchiveClient } from "./client.ts";

let client: ArchiveClient | null = null;

export function pageArchive(): ArchiveClient {
  client ??= createBrowserArchiveClient();
  return client;
}

/** Lets other pages (the Archive tab, the side panel) know the archive changed. */
export const ARCHIVE_CHANNEL = "darshan_kgraph_archive";
export function announceArchiveChange(): void {
  try {
    const c = new BroadcastChannel(ARCHIVE_CHANNEL);
    c.postMessage("changed");
    c.close();
  } catch {
    /* other pages refresh on focus */
  }
}
