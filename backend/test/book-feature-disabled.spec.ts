import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BookFeatureDisabledGuard } from '../src/modules/book/book-feature-disabled.guard';
import {
  ActivityBooksController,
  BookController,
  BookShelfController,
} from '../src/modules/book/book.controller';
import { StaffBooksController } from '../src/modules/book/staff-book.controller';

describe('M8 book feature shutdown', () => {
  it.each([
    BookController,
    BookShelfController,
    ActivityBooksController,
    StaffBooksController,
  ])('blocks every route on %p', (controller) => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[];
    expect(guards).toContain(BookFeatureDisabledGuard);
  });

  it('returns the same 404 as an unavailable resource', () => {
    let thrown: unknown;
    try {
      new BookFeatureDisabledGuard().canActivate();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ status: 404, code: 'RESOURCE_NOT_FOUND' });
  });
});
