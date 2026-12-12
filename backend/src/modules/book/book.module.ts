import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../../infrastructure/audit/audit.module';
import {
  BookController,
  BookShelfController,
  ActivityBooksController,
} from './book.controller';
import { StaffBooksController } from './staff-book.controller';
import { BookService } from './book.service';
import { BookPreviewService } from './book-preview.service';
import { FileModule } from '../file/file.module';
import { PlatformModule } from '../platform/platform.module';
import { BookFeatureDisabledGuard } from './book-feature-disabled.guard';

@Module({
  imports: [AuthModule, AuditModule, FileModule, PlatformModule],
  controllers: [
    BookController,
    BookShelfController,
    ActivityBooksController,
    StaffBooksController,
  ],
  providers: [BookService, BookPreviewService, BookFeatureDisabledGuard],
  exports: [BookService],
})
export class BookModule {}
