import { BookPreviewService } from '../src/modules/book/book-preview.service';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';

function pdf(width: number, height: number): Buffer {
  let result = '%PDF-1.4\n';
  const offsets = [0];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << >> /Contents 4 0 R >>`,
    '<< /Length 0 >>\nstream\n\nendstream',
  ];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(result));
    result += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(result);
  result +=
    'xref\n0 5\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(result);
}

type Renderer = {
  renderPdfPages(bytes: Buffer): Promise<{ pages: Buffer[] }>;
  convertOfficeToPdf(bytes: Buffer, name: string): Promise<Buffer>;
};
describe('bounded document preview subprocess', () => {
  const config = { get: () => 'missing-private-directory/soffice' } as unknown as ConfigService<
    EnvironmentVariables,
    true
  >;
  const service = new BookPreviewService(config) as unknown as Renderer;
  it('renders a normal PDF without loading native rendering into the API process', async () => {
    const result = await service.renderPdfPages(pdf(100, 100));
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0].subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  }, 15000);
  it('rejects excessive page dimensions and keeps the caller alive', async () => {
    await expect(service.renderPdfPages(pdf(100000, 100000))).rejects.toMatchObject({
      status: 503,
    });
  }, 15000);
  it('does not return executable paths or OS error messages on Office conversion errors', async () => {
    await expect(
      service.convertOfficeToPdf(Buffer.from('content'), 'document.docx'),
    ).rejects.toMatchObject({ message: '文档转换不可用' });
  });
});
