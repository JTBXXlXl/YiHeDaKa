import { MODULE_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../src/app.module';
import { FeedbackModule } from '../src/modules/feedback/feedback.module';

describe('Feedback API retirement (B8-16 / V-02)', () => {
  it('does not mount FeedbackModule on AppModule', () => {
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule) as unknown[];
    expect(imports).toBeDefined();
    expect(imports).not.toContain(FeedbackModule);
    expect(
      imports.some(
        (entry) =>
          entry === FeedbackModule ||
          (typeof entry === 'function' && entry.name === 'FeedbackModule'),
      ),
    ).toBe(false);
  });
});
