import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PDFDocument } from 'pdf-lib';
import { MergePdfs } from './merge-pdfs';
import { FileAccessService, PDF_TYPES } from '../file-access.service';

async function createPdfFile(name: string, pageWidths: number[]): Promise<File> {
  const doc = await PDFDocument.create();
  for (const width of pageWidths) {
    doc.addPage([width, 400]);
  }
  const bytes = await doc.save();
  return new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('MergePdfs', () => {
  let component: MergePdfs;
  let fixture: ComponentFixture<MergePdfs>;
  let pickSpy: ReturnType<typeof vi.fn>;
  let fromDropSpy: ReturnType<typeof vi.fn>;
  let saveSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    pickSpy = vi.fn().mockResolvedValue(null);
    fromDropSpy = vi.fn().mockResolvedValue([]);
    saveSpy = vi.fn().mockResolvedValue('saved');

    await TestBed.configureTestingModule({
      imports: [MergePdfs],
      providers: [
        {
          provide: FileAccessService,
          useValue: {
            pick: pickSpy,
            fromDrop: fromDropSpy,
            save: saveSpy,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MergePdfs);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('merges dropped PDFs locally in the chosen order and saves in the first file folder', async () => {
    const first = await createPdfFile('part-1.pdf', [200, 300]);
    const second = await createPdfFile('part-2.PDF', [400]);
    const txt = new File(['hi'], 'notes.txt');
    fromDropSpy.mockResolvedValue([first, second, txt]);

    await component.onDrop({ preventDefault: vi.fn() } as unknown as DragEvent);

    expect(component.files()).toEqual([first, second]);
    expect(component.warning()).toContain('notes.txt');

    component.moveUp(1);
    expect(component.files()).toEqual([second, first]);
    expect(component.outputFileName()).toBe('part-2-merged.pdf');

    await component.merge();

    expect(saveSpy).toHaveBeenCalledWith(
      expect.any(Blob),
      'part-2-merged.pdf',
      second,
      PDF_TYPES,
      { deferOnGestureExpired: true }
    );
    const savedBlob: Blob = saveSpy.mock.calls[0][0];
    const mergedDoc = await PDFDocument.load(await readBlobBytes(savedBlob));
    expect(mergedDoc.getPageCount()).toBe(3);
    expect(mergedDoc.getPages().map((p) => p.getWidth())).toEqual([400, 200, 300]);
    expect(component.inProgress()).toBe(false);
  });

  it('requires at least two PDFs before merging', async () => {
    const onlyOne = await createPdfFile('single.pdf', [200]);
    pickSpy.mockResolvedValue([onlyOne]);

    await component.pickFiles(new Event('click'));
    await component.merge();

    expect(pickSpy).toHaveBeenCalledWith(expect.any(Event), PDF_TYPES, true);
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('shows a readable error when one of the PDFs is corrupted', async () => {
    const valid = await createPdfFile('ok.pdf', [200]);
    const broken = new File(['not a pdf'], 'broken.pdf', { type: 'application/pdf' });
    fromDropSpy.mockResolvedValue([valid, broken]);
    await component.onDrop({ preventDefault: vi.fn() } as unknown as DragEvent);

    await component.merge();

    expect(component.error()).toContain('broken.pdf');
    expect(saveSpy).not.toHaveBeenCalled();
    expect(component.inProgress()).toBe(false);
  });

  it('keeps the merged PDF ready to save when browser user activation expires', async () => {
    const f1 = await createPdfFile('a.pdf', [200]);
    const f2 = await createPdfFile('b.pdf', [300]);
    fromDropSpy.mockResolvedValue([f1, f2]);
    await component.onDrop({ preventDefault: vi.fn() } as unknown as DragEvent);

    saveSpy.mockResolvedValueOnce('needs-gesture').mockResolvedValueOnce('saved');

    await component.merge();
    expect(component.pendingSave()?.name).toBe('a-merged.pdf');

    await component.savePending();
    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(saveSpy.mock.calls[1][2]).toBe(f1);
    expect(component.pendingSave()).toBeNull();
  });
});
