import { createHmac } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PhoneBindingSource, PhoneBindingStatus, Prisma } from '@prisma/client';
import {
  encryptPhone,
  hashPhone,
  phoneHashCandidates,
  resolvePhoneEncryptionKeys,
  resolvePhoneHashPeppers,
} from '../../common/crypto/phone-crypto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../infrastructure/audit/audit.service';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import type { PhoneBindingDto } from './phone-binding.dto';
import { PhoneUnbindPolicyService } from './phone-unbind-policy.service';
import { WechatPhoneService } from './wechat-phone.service';

@Injectable()
export class PhoneBindingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly wechat: WechatPhoneService,
    private readonly policy: PhoneUnbindPolicyService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async get(userId: string): Promise<PhoneBindingDto> {
    const binding = await this.prisma.userPhoneBinding.findFirst({
      where: { userId, status: PhoneBindingStatus.ACTIVE },
    });
    return binding
      ? { bound: true, maskedPhone: binding.phoneMasked, boundAt: binding.boundAt.toISOString() }
      : { bound: false };
  }

  async bind(userId: string, code: string, requestId: string): Promise<PhoneBindingDto> {
    return this.bindOrReplace(userId, code, requestId, false);
  }

  async replace(
    userId: string,
    code: string,
    requestId: string,
    reason?: string,
  ): Promise<PhoneBindingDto> {
    return this.bindOrReplace(userId, code, requestId, true, reason);
  }

  async unbind(userId: string, requestId: string, reason?: string): Promise<PhoneBindingDto> {
    const blockers = await this.policy.blockingReasons(userId);
    if (blockers.length)
      throw new AppException(
        ErrorCode.PHONE_UNBIND_BLOCKED,
        '当前账号不满足解绑条件',
        HttpStatus.CONFLICT,
        { reasons: blockers },
      );
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.userPhoneBinding.findFirst({
        where: { userId, status: PhoneBindingStatus.ACTIVE },
      });
      if (!current)
        throw new AppException(
          ErrorCode.PHONE_NOT_BOUND,
          '当前账号未绑定手机号',
          HttpStatus.CONFLICT,
        );
      const now = new Date();
      await tx.userPhoneBinding.update({
        where: { id: current.id },
        data: { status: PhoneBindingStatus.UNBOUND, unboundAt: now },
      });
      await this.writeAudit(
        tx,
        userId,
        'UNBIND',
        current.phoneMasked,
        undefined,
        reason,
        requestId,
      );
      await this.writeSharedAudit(tx, userId, current.id, 'PHONE_UNBOUND', requestId);
      await this.outbox.enqueue(
        {
          aggregateType: 'PhoneBinding',
          aggregateId: current.id,
          eventType: 'User.PhoneUnbound',
          version: 1,
          payload: { userId },
          requestId,
        },
        tx,
      );
      return { bound: false };
    });
  }

  private async bindOrReplace(
    userId: string,
    code: string,
    requestId: string,
    replacing: boolean,
    reason?: string,
  ): Promise<PhoneBindingDto> {
    const codeHash = this.hash(code, 'AUTH_TOKEN_PEPPER');
    try {
      await this.prisma.wechatPhoneCode.create({ data: { codeHash } });
    } catch (error) {
      if (this.unique(error))
        throw new AppException(
          ErrorCode.WECHAT_PHONE_CODE_INVALID,
          '微信手机号凭证无效',
          HttpStatus.UNAUTHORIZED,
        );
      throw error;
    }
    const phone = await this.wechat.exchange(code);
    const normalized = `+${phone.countryCode}${phone.purePhoneNumber}`;
    const phoneHash = this.hashPhoneNormalized(normalized);
    const phoneMasked = this.mask(phone.countryCode, phone.purePhoneNumber);
    const ciphertext = this.encryptPhoneNormalized(normalized);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await tx.userPhoneBinding.findFirst({
          where: { userId, status: PhoneBindingStatus.ACTIVE },
        });
        if (!replacing && current)
          throw new AppException(
            ErrorCode.PHONE_ALREADY_BOUND,
            '当前账号已绑定手机号',
            HttpStatus.CONFLICT,
          );
        if (replacing && !current)
          throw new AppException(
            ErrorCode.PHONE_NOT_BOUND,
            '当前账号未绑定手机号',
            HttpStatus.CONFLICT,
          );
        const hashCandidates = this.phoneHashLookupCandidates(normalized);
        const occupied = await tx.userPhoneBinding.findFirst({
          where: {
            phoneHash: { in: hashCandidates },
            status: PhoneBindingStatus.ACTIVE,
            userId: { not: userId },
          },
        });
        if (occupied)
          throw new AppException(
            ErrorCode.PHONE_BOUND_TO_ANOTHER_ACCOUNT,
            '该手机号已绑定其他账号',
            HttpStatus.CONFLICT,
          );
        if (current) {
          await tx.userPhoneBinding.update({
            where: { id: current.id },
            data: { status: PhoneBindingStatus.REPLACED, unboundAt: new Date() },
          });
        }
        const created = await tx.userPhoneBinding.create({
          data: {
            userId,
            countryCode: phone.countryCode,
            phoneCiphertext: ciphertext,
            phoneHash,
            phoneMasked,
            source: PhoneBindingSource.WECHAT_DYNAMIC_CODE,
          },
        });
        const action = current ? 'REPLACE' : 'BIND';
        await this.writeAudit(
          tx,
          userId,
          action,
          current?.phoneMasked,
          phoneMasked,
          reason,
          requestId,
        );
        await this.writeSharedAudit(tx, userId, created.id, `PHONE_${action}ED`, requestId);
        await this.outbox.enqueue(
          {
            aggregateType: 'PhoneBinding',
            aggregateId: created.id,
            eventType: current ? 'User.PhoneReplaced' : 'User.PhoneBound',
            version: 1,
            payload: { userId, bindingId: created.id },
            requestId,
          },
          tx,
        );
        return { bound: true, maskedPhone: phoneMasked, boundAt: created.boundAt.toISOString() };
      });
    } catch (error) {
      if (this.unique(error))
        throw new AppException(
          ErrorCode.PHONE_BOUND_TO_ANOTHER_ACCOUNT,
          '该手机号已绑定其他账号',
          HttpStatus.CONFLICT,
        );
      throw error;
    }
  }

  private async writeAudit(
    tx: Prisma.TransactionClient,
    userId: string,
    action: string,
    oldPhoneMasked: string | undefined,
    newPhoneMasked: string | undefined,
    reason: string | undefined,
    requestId: string,
  ): Promise<void> {
    await tx.phoneBindingAuditLog.create({
      data: { userId, action, oldPhoneMasked, newPhoneMasked, reason, requestId },
    });
  }

  private async writeSharedAudit(
    tx: Prisma.TransactionClient,
    userId: string,
    targetId: string,
    action: string,
    requestId: string,
  ): Promise<void> {
    await this.audit.write(
      { actorId: userId, action, targetType: 'PhoneBinding', targetId, requestId },
      tx,
    );
  }

  private encryptPhoneNormalized(value: string): string {
    const keys = resolvePhoneEncryptionKeys(
      this.config.get('PHONE_ENCRYPTION_KEY', { infer: true }),
      this.config.get('PHONE_ENCRYPTION_KEY_PREVIOUS', { infer: true }),
    );
    if (!keys[0])
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '手机号服务尚未配置',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    return encryptPhone(value, keys[0]);
  }

  private hashPhoneNormalized(value: string): string {
    const pepper = this.config.get('PHONE_HASH_PEPPER', { infer: true });
    if (!pepper)
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '手机号服务尚未配置',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    return hashPhone(value, pepper);
  }

  private phoneHashLookupCandidates(value: string): string[] {
    const peppers = resolvePhoneHashPeppers(
      this.config.get('PHONE_HASH_PEPPER', { infer: true }),
      this.config.get('PHONE_HASH_PEPPER_PREVIOUS', { infer: true }),
    );
    return phoneHashCandidates(value, peppers);
  }

  private hash(value: string, keyName: 'AUTH_TOKEN_PEPPER' | 'PHONE_HASH_PEPPER'): string {
    const pepper = this.config.get(keyName, { infer: true });
    if (!pepper)
      throw new AppException(
        ErrorCode.SERVICE_UNAVAILABLE,
        '手机号服务尚未配置',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    return createHmac('sha256', pepper).update(value).digest('hex');
  }

  private mask(countryCode: string, phone: string): string {
    const visibleStart = phone.slice(0, Math.min(3, Math.max(1, phone.length - 4)));
    const visibleEnd = phone.slice(-4);
    return `+${countryCode} ${visibleStart}${'*'.repeat(Math.max(2, phone.length - visibleStart.length - 4))}${visibleEnd}`;
  }

  private unique(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
