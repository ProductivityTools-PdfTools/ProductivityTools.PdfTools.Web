import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { MergePdfs } from './merge-pdfs';
import { ToolsService } from '../tools.service';
import { FileAccessService, PDF_TYPES } from '../file-access.service';

describe('MergePdfs', () => {
  let component: MergePdfs;
  let fixture: ComponentFixture<MergePdfs>;
  let mergePdfsSpy: ReturnType<typeof vi.fn>;
  let pickSpy: ReturnType<typeof vi.fn>;
  let fromDropSpy: ReturnType<typeof vi.fn>;
  let saveSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    mergePdfsSpy = vi.fn();
    pickSpy = vi.fn().mockResolvedValue(null);
    fromDropSpy = vi.fn().mockResolvedValue([]);
    saveSpy = vi.fn();

    await TestBed.configureTestingModule({
      imports: [MergePdfs],
      providers: [
        { provide: ToolsService, useValue: { mergePdfs: mergePdfsSpy } },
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

  it('accepts dropped PDFs, skips non-PDFs, allows reordering and saves in the first file folder', async () => {
    const first = new File(['%PDF'], 'part-1.pdf');
    const second = new File(['%PDF'], 'part-2.PDF');
    const txt = new File(['hi'], 'notes.txt');
    fromDropSpy.mockResolvedValue([first, second, txt]);

    const dropEvent = { preventDefault: vi.fn() } as unknown as DragEvent;
    await component.onDrop(dropEvent);

    expect(component.files()).toEqual([first, second]);
    expect(component.warning()).toContain('notes.txt');

    component.moveUp(1);
    expect(component.files()).toEqual([second, first]);
    expect(component.outputFileName()).toBe('part-2-merged.pdf');

    const mergedBlob = new Blob(['%PDF'], { type: 'application/pdf' });
    mergePdfsSpy.mockReturnValue(of(new HttpResponse({ body: mergedBlob })));

    component.merge();

    expect(mergePdfsSpy).toHaveBeenCalledWith([second, first]);
    expect(saveSpy).toHaveBeenCalledWith(mergedBlob, 'part-2-merged.pdf', second, PDF_TYPES);
    expect(component.inProgress()).toBe(false);
  });

  it('requires at least two PDFs before merging', async () => {
    const onlyOne = new File(['%PDF'], 'single.pdf');
    pickSpy.mockResolvedValue([onlyOne]);

    await component.pickFiles(new Event('click'));
    component.merge();

    expect(pickSpy).toHaveBeenCalledWith(expect.any(Event), PDF_TYPES, true);
    expect(mergePdfsSpy).not.toHaveBeenCalled();
  });

  it('displays readable error message from the backend JSON blob', async () => {
    const f1 = new File(['%PDF'], 'a.pdf');
    const f2 = new File(['bad'], 'secret.pdf');
    fromDropSpy.mockResolvedValue([f1, f2]);
    await component.onDrop({ preventDefault: vi.fn() } as unknown as DragEvent);

    const errorBlob = new Blob([JSON.stringify({ message: 'Password-protected PDF is not supported: secret.pdf' })], {
      type: 'application/json',
    });
    mergePdfsSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: errorBlob })));

    component.merge();
    await vi.waitFor(() => {
      expect(component.error()).toBe('Merging failed: Password-protected PDF is not supported: secret.pdf');
    });
    expect(component.inProgress()).toBe(false);
  });
});
