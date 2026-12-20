import { Component, computed, inject, signal } from '@angular/core';
import { FileAccessService, PDF_TYPES } from '../file-access.service';
import { StatusService } from '../../status/status.service';

interface PendingSave {
  blob: Blob;
  name: string;
  sourceFile: File;
}

/**
 * Merges PDF files locally in the browser using pdf-lib.
 * Local merging avoids Cloud Run's 32 MB HTTP/1.1 upload limit and handles
 * large PDF sets (e.g. 250+ MB) in seconds without uploading over the network.
 */
@Component({
  selector: 'app-merge-pdfs',
  imports: [],
  templateUrl: './merge-pdfs.html',
  styleUrl: './merge-pdfs.css',
})
export class MergePdfs {
  private readonly fileAccess = inject(FileAccessService);
  private readonly status = inject(StatusService);

  files = signal<File[]>([]);
  dragOver = signal(false);
  inProgress = signal(false);
  progress = signal<string | null>(null);
  error = signal<string | null>(null);
  warning = signal<string | null>(null);
  /** Populated only if Chrome's 5s user-gesture window expired during a very large merge. */
  pendingSave = signal<PendingSave | null>(null);

  // Suffix "-merged" prevents accidentally overwriting the first source PDF in the same folder.
  outputFileName = computed(() => {
    const first = this.files()[0];
    if (!first) return 'merged.pdf';
    const dot = first.name.lastIndexOf('.');
    const baseName = dot > 0 ? first.name.substring(0, dot) : first.name;
    return `${baseName}-merged.pdf`;
  });

  totalSizeLabel = computed(() => {
    const bytes = this.files().reduce((sum, f) => sum + f.size, 0);
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${bytes} B`;
  });

  onDragOver(event: DragEvent) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.dragOver.set(true);
  }

  onDragLeave(event: DragEvent) {
    event.preventDefault();
    this.dragOver.set(false);
  }

  async onDrop(event: DragEvent) {
    event.preventDefault();
    this.dragOver.set(false);
    // Keeps file handles (Chrome/Edge) so the merged PDF can be saved next to the source files.
    this.addFiles(await this.fileAccess.fromDrop(event));
  }

  onFilesSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    // Reset the input so the same file can be selected again.
    input.value = '';
  }

  /** Uses the File System Access picker when available (so the result can be saved next to the PDFs). */
  async pickFiles(event: Event) {
    const picked = await this.fileAccess.pick(event, PDF_TYPES, true);
    if (picked) this.addFiles(picked);
  }

  private addFiles(selected: File[]) {
    const supported = selected.filter((f) => this.extension(f.name) === 'pdf');
    const skipped = selected.filter((f) => !supported.includes(f));

    // Append to the current list so PDFs can be added in several rounds.
    this.files.update((current) => [...current, ...supported]);
    this.error.set(null);
    this.pendingSave.set(null);
    this.warning.set(skipped.length > 0
      ? `Skipped (supported: .pdf): ${skipped.map((f) => f.name).join(', ')}`
      : null);
  }

  private extension(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot >= 0 ? name.substring(dot + 1).toLowerCase() : '';
  }

  moveUp(index: number) {
    if (index === 0) return;
    this.pendingSave.set(null);
    this.files.update((current) => {
      const copy = [...current];
      [copy[index - 1], copy[index]] = [copy[index], copy[index - 1]];
      return copy;
    });
  }

  moveDown(index: number) {
    if (index === this.files().length - 1) return;
    this.pendingSave.set(null);
    this.files.update((current) => {
      const copy = [...current];
      [copy[index], copy[index + 1]] = [copy[index + 1], copy[index]];
      return copy;
    });
  }

  remove(index: number) {
    this.pendingSave.set(null);
    this.files.update((current) => current.filter((_, i) => i !== index));
  }

  /** Removes all added files and starts over. */
  reset() {
    this.files.set([]);
    this.error.set(null);
    this.warning.set(null);
    this.progress.set(null);
    this.pendingSave.set(null);
  }

  async merge() {
    const files = this.files();
    if (files.length < 2) return;

    this.inProgress.set(true);
    this.error.set(null);
    this.pendingSave.set(null);
    this.progress.set(`Merging 1 / ${files.length}...`);

    const opId = this.status.start(`Merging ${files.length} PDFs...`);
    try {
      const { PDFDocument } = await import('pdf-lib');
      const merged = await PDFDocument.create();

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        this.progress.set(`Merging ${i + 1} / ${files.length}...`);
        await this.nextTick();

        const bytes = await this.readBytes(file);
        let source;
        try {
          source = await PDFDocument.load(bytes);
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.toLowerCase().includes('encrypted')) {
            throw new Error(`Password-protected PDF is not supported: ${file.name}`);
          }
          throw new Error(`Unsupported or corrupted PDF: ${file.name}`);
        }

        const copiedPages = await merged.copyPages(source, source.getPageIndices());
        for (const page of copiedPages) {
          merged.addPage(page);
        }
      }

      this.progress.set('Building PDF...');
      await this.nextTick();

      // useObjectStreams: false is faster and uses significantly less RAM for 200+ MB PDFs.
      const mergedBytes = await merged.save({ useObjectStreams: false });
      const blob = new Blob([new Uint8Array(mergedBytes)], { type: 'application/pdf' });
      const outputName = this.outputFileName();

      this.status.success(opId, `Merged ${files.length} PDFs`);

      const saveResult = await this.fileAccess.save(blob, outputName, files[0], PDF_TYPES, {
        deferOnGestureExpired: true,
      });
      if (saveResult === 'needs-gesture') {
        this.pendingSave.set({ blob, name: outputName, sourceFile: files[0] });
      }
    } catch (err) {
      console.error('Error merging PDFs:', err);
      const message = err instanceof Error && err.message ? err.message : 'Merging failed.';
      this.error.set(`Merging failed: ${message}`);
      this.status.error(opId, 'Merge PDFs failed');
    } finally {
      this.inProgress.set(false);
      this.progress.set(null);
    }
  }

  async savePending() {
    const pending = this.pendingSave();
    if (!pending) return;
    const result = await this.fileAccess.save(pending.blob, pending.name, pending.sourceFile, PDF_TYPES);
    if (result === 'saved' || result === 'downloaded') {
      this.pendingSave.set(null);
    }
  }

  private readBytes(file: File): Promise<Uint8Array> {
    if (typeof file.arrayBuffer === 'function') {
      return file.arrayBuffer().then((buf) => new Uint8Array(buf));
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
  }

  private nextTick(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
}
