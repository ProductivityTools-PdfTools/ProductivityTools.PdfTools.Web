import { Component, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { ToolsService } from '../tools.service';
import { FileAccessService, PDF_TYPES } from '../file-access.service';

@Component({
  selector: 'app-merge-pdfs',
  imports: [],
  templateUrl: './merge-pdfs.html',
  styleUrl: './merge-pdfs.css',
})
export class MergePdfs {
  constructor(private toolsService: ToolsService) { }

  private readonly fileAccess = inject(FileAccessService);

  files = signal<File[]>([]);
  dragOver = signal(false);
  inProgress = signal(false);
  error = signal<string | null>(null);
  warning = signal<string | null>(null);

  // Suffix "-merged" prevents accidentally overwriting the first source PDF in the same folder.
  outputFileName = computed(() => {
    const first = this.files()[0];
    if (!first) return 'merged.pdf';
    const dot = first.name.lastIndexOf('.');
    const baseName = dot > 0 ? first.name.substring(0, dot) : first.name;
    return `${baseName}-merged.pdf`;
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
    this.files.update((current) => {
      const copy = [...current];
      [copy[index - 1], copy[index]] = [copy[index], copy[index - 1]];
      return copy;
    });
  }

  moveDown(index: number) {
    if (index === this.files().length - 1) return;
    this.files.update((current) => {
      const copy = [...current];
      [copy[index], copy[index + 1]] = [copy[index + 1], copy[index]];
      return copy;
    });
  }

  remove(index: number) {
    this.files.update((current) => current.filter((_, i) => i !== index));
  }

  /** Removes all added files and starts over. */
  reset() {
    this.files.set([]);
    this.error.set(null);
    this.warning.set(null);
  }

  merge() {
    const files = this.files();
    if (files.length < 2) return;

    this.inProgress.set(true);
    this.error.set(null);
    this.toolsService.mergePdfs(files).subscribe({
      next: (event: any) => {
        if (event.type === HttpEventType.Response) {
          const blob = event.body;
          if (blob) {
            // The save dialog opens in the folder of the first PDF on the list.
            this.fileAccess.save(blob, this.outputFileName(), files[0], PDF_TYPES);
          }
          this.inProgress.set(false);
        }
      },
      error: async (error: unknown) => {
        console.error('Error:', error);
        this.error.set(await this.errorMessage(error));
        this.inProgress.set(false);
      }
    });
  }

  /** The API returns a JSON error ({ message: ... }), but with responseType 'blob' it arrives as a Blob. */
  private async errorMessage(error: unknown): Promise<string> {
    const fallback = 'Merging failed.';
    if (!(error instanceof HttpErrorResponse)) return fallback;
    try {
      const body = error.error instanceof Blob ? JSON.parse(await this.readBlobText(error.error)) : error.error;
      return body?.message ? `Merging failed: ${body.message}` : `${fallback} (${error.status})`;
    } catch {
      return `${fallback} (${error.status})`;
    }
  }

  private readBlobText(blob: Blob): Promise<string> {
    if (typeof blob.text === 'function') {
      return blob.text();
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
  }
}
