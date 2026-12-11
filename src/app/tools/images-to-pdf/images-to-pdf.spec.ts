import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpResponse } from '@angular/common/http';
import { of } from 'rxjs';
import { ImagesToPdf } from './images-to-pdf';
import { ToolsService } from '../tools.service';
import { FileAccessService, IMAGE_TYPES, PDF_TYPES } from '../file-access.service';

describe('ImagesToPdf', () => {
  let component: ImagesToPdf;
  let fixture: ComponentFixture<ImagesToPdf>;
  let imagesToPdfSpy: ReturnType<typeof vi.fn>;
  let pickSpy: ReturnType<typeof vi.fn>;
  let fromDropSpy: ReturnType<typeof vi.fn>;
  let saveSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    imagesToPdfSpy = vi.fn();
    pickSpy = vi.fn().mockResolvedValue(null);
    fromDropSpy = vi.fn().mockResolvedValue([]);
    saveSpy = vi.fn();

    await TestBed.configureTestingModule({
      imports: [ImagesToPdf],
      providers: [
        { provide: ToolsService, useValue: { imagesToPdf: imagesToPdfSpy } },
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

    fixture = TestBed.createComponent(ImagesToPdf);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('keeps file handles from drag & drop and passes the first image to save()', async () => {
    const img1 = new File(['a'], 'scan-1.jpg');
    const img2 = new File(['b'], 'scan-2.png');
    const txt = new File(['c'], 'notes.txt');
    fromDropSpy.mockResolvedValue([img1, img2, txt]);

    const dropEvent = { preventDefault: vi.fn() } as unknown as DragEvent;
    await component.onDrop(dropEvent);

    expect(fromDropSpy).toHaveBeenCalledWith(dropEvent);
    expect(component.files()).toEqual([img1, img2]);
    expect(component.warning()).toContain('notes.txt');

    const pdfBlob = new Blob(['%PDF'], { type: 'application/pdf' });
    imagesToPdfSpy.mockReturnValue(of(new HttpResponse({ body: pdfBlob })));

    component.convert();

    expect(saveSpy).toHaveBeenCalledWith(pdfBlob, 'scan-1.pdf', img1, PDF_TYPES);
  });

  it('picks images through FileAccessService so handles are preserved', async () => {
    const img = new File(['a'], 'photo.png');
    pickSpy.mockResolvedValue([img]);

    const clickEvent = new Event('click');
    await component.pickFiles(clickEvent);

    expect(pickSpy).toHaveBeenCalledWith(clickEvent, IMAGE_TYPES, true);
    expect(component.files()).toEqual([img]);
  });
});
