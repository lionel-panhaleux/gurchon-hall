import { saveReading, type ScansDb } from "../../offline/vtes";
import type { CardReader } from "./scanClient";

/** `unavailable` : le moteur ne s'est pas chargé ; les photos attendent, rien n'est perdu. */
export type QueueState = "idle" | "loading" | "reading" | "unavailable";

/**
 * Lit les photos en attente, une à la fois, la plus ancienne d'abord. Le moteur
 * se charge à la première photo et sert à toutes les suivantes.
 */
export class ScanQueue {
  private state: QueueState = "idle";
  private reader: CardReader | null = null;
  private running = false;
  private open = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly db: ScansDb,
    private readonly openReader: () => Promise<CardReader>,
  ) {}

  readonly snapshot = (): QueueState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** L'écran s'ouvre. Une file fermée peut se rouvrir (double montage de React en développement). */
  start(): void {
    this.open = true;
    void this.wake();
  }

  /** À appeler quand une photo arrive, ou pour réessayer après un échec de chargement. */
  async wake(): Promise<void> {
    if (this.running || !this.open) return;
    this.running = true;
    try {
      while (this.open && (await this.readNext()));
    } finally {
      this.running = false;
    }
  }

  close(): void {
    this.open = false;
    this.reader?.close();
    this.reader = null;
  }

  private set(state: QueueState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  /** Vrai s'il faut continuer. */
  private async readNext(): Promise<boolean> {
    const [next] = await this.db.scans.where("status").equals("queued").sortBy("takenAt");
    if (!next?.photo) {
      this.set("idle");
      return false;
    }
    const reader = await this.ensureReader();
    if (!reader) return false;
    this.set("reading");
    try {
      const { reading, preview } = await reader.read(next.photo);
      await saveReading(this.db, next.id, reading, preview);
    } catch {
      // Lecteur fermé pendant la lecture : la photo reste à lire. Sinon elle est
      // illisible, et la carte se choisit à la main.
      if (this.reader === reader) await saveReading(this.db, next.id, null);
    }
    return true;
  }

  private async ensureReader(): Promise<CardReader | null> {
    if (this.reader) return this.reader;
    this.set("loading");
    try {
      const reader = await this.openReader();
      if (!this.open) {
        reader.close();
        return null;
      }
      this.reader = reader;
      return reader;
    } catch {
      this.set("unavailable");
      return null;
    }
  }
}
