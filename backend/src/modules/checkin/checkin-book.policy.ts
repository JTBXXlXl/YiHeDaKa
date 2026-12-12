import { HttpStatus } from '@nestjs/common';
import { BookReviewStatus, BookStatus, BookVisibility, Prisma } from '@prisma/client';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';

const required = () =>
  new AppException(ErrorCode.BOOK_REQUIRED, '请先选择本书再提交', HttpStatus.BAD_REQUEST);
const invalid = () =>
  new AppException(
    ErrorCode.BOOK_NOT_IN_ACTIVITY,
    '该书不在本活动允许范围内，请重新选书',
    HttpStatus.BAD_REQUEST,
  );

/** Call after locking the activity row; binding mutations use the same lock. */
export async function assertCheckinBook(
  tx: Prisma.TransactionClient,
  activityId: string,
  groupId: string | null,
  userId: string,
  bookId?: string | null,
  standaloneTask = false,
): Promise<{ id: string; title: string } | null> {
  // 圈内独立任务按普通打卡处理；历史绑定不应强迫成员选书。
  if (standaloneTask) return null;
  const bindings = await tx.activityBookBinding.count({ where: { activityId } });
  if (!bookId) {
    if (bindings) throw required();
    return null;
  }
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(bookId)) throw invalid();
  if (groupId) await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM books WHERE id = ${bookId}::uuid FOR UPDATE`;
  const book = await tx.book.findUnique({ where: { id: bookId } });
  if (!book || book.status !== BookStatus.ACTIVE) throw invalid();
  const publicBook =
    book.visibility === BookVisibility.PUBLIC && book.reviewStatus === BookReviewStatus.APPROVED;
  if (book.reviewStatus === BookReviewStatus.WITHDRAWN && book.createdByUserId !== userId)
    throw invalid();
  if (bindings) {
    const binding = await tx.activityBookBinding.findUnique({
      where: { activityId_bookId: { activityId, bookId } },
    });
    if (!binding) throw invalid();
  } else if (book.createdByUserId !== userId && !publicBook) {
    if (!groupId) throw invalid();
    const shelf = await tx.groupBook.findUnique({ where: { groupId_bookId: { groupId, bookId } } });
    if (!shelf) throw invalid();
  }
  return { id: book.id, title: book.title };
}
