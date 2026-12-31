import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { QueuedDomainEvent } from './outbox.types';
import { projectGroupInviteReview } from '../../modules/invite/invite-analytics.projector';
import { projectStatisticsEvent } from '../../modules/statistics/aggregate.projector';
import {
  groupInboxKinds,
  projectGroupInbox,
} from '../../modules/notification/group-inbox.projector';

type EventHandler = (
  event: QueuedDomainEvent,
  transaction: Prisma.TransactionClient,
) => Promise<void>;

@Injectable()
export class EventHandlerRegistry {
  private readonly logger = new Logger(EventHandlerRegistry.name);
  private readonly handlers = new Map<string, EventHandler>();

  constructor() {
    this.register('System.NoopRequested', 1, (event) => {
      this.logger.debug({ event: 'noop_domain_event_handled', eventId: event.eventId });
      return Promise.resolve();
    });
    this.register('Auth.SessionStarted', 1, () => Promise.resolve());
    this.register('Auth.SessionRotated', 1, () => Promise.resolve());
    this.register('Auth.SessionRevoked', 1, () => Promise.resolve());
    this.register('Auth.AccountDisabled', 1, () => Promise.resolve());
    for (const eventType of [
      'Group.Created',
      'Group.Updated',
      'Group.MemberJoined',
      'Group.JoinRequested',
      'Group.JoinWithdrawn',
      'Group.MemberRemoved',
      'Group.AdminGranted',
      'Group.AdminRevoked',
      'Group.MemberDisabled',
      'Group.MemberEnabled',
      'Group.MemberAutoEnabled',
      'Group.MemberLeft',
      'Group.OwnerTransferred',
      'Group.Dissolved',
      'Group.MemberCategoryCreated',
      'Group.MemberCategoryAssigned',
      'Group.MemberCategoryUnassigned',
      'Group.MemberCategoryDeleted',
      'Group.MemberCapabilityGranted',
      'Group.MemberCapabilityRevoked',
    ]) {
      this.register(
        eventType,
        1,
        groupInboxKinds[eventType] ? projectGroupInbox : () => Promise.resolve(),
      );
    }
    for (const type of ['Group.JoinApproved', 'Group.JoinRejected'])
      this.register(type, 1, async (event, tx) => {
        await projectGroupInviteReview(event, tx);
        await projectGroupInbox(event, tx);
      });
    for (const eventType of [
      'Plan.Created',
      'Plan.Updated',
      'Plan.Published',
      'Plan.Ended',
      'Plan.Archived',
      'Plan.TaskBound',
      'Plan.TaskUnbound',
    ])
      this.register(eventType, 1, () => Promise.resolve());
    for (const eventType of [
      'Activity.DraftCreated',
      'Activity.DraftUpdated',
      'Activity.Updated',
      'Activity.Archived',
    ]) {
      this.register(eventType, 1, () => Promise.resolve());
    }
    this.register('Activity.Published', 1, async (event, tx) => {
      await projectStatisticsEvent(event, tx);
      await projectGroupInbox(event, tx);
    });
    for (const eventType of ['Activity.Ended', 'Activity.MemberJoined'])
      this.register(eventType, 1, projectStatisticsEvent);
    for (const eventType of [
      'Invite.Created',
      'Invite.Revoked',
      'Invite.Joined',
      'Invite.JoinRequested',
      'Invite.JoinApproved',
      'Invite.JoinRejected',
    ]) {
      this.register(eventType, 1, () => Promise.resolve());
    }
    for (const eventType of [
      'Template.Created',
      'Template.Updated',
      'Template.Archived',
      'Template.Used',
    ]) {
      this.register(eventType, 1, () => Promise.resolve());
    }
    for (const eventType of [
      'Upload.SessionCreated',
      'Upload.SessionCompleted',
      'Upload.SessionCanceled',
    ]) {
      this.register(eventType, 1, () => Promise.resolve());
    }
    this.register('File.DeletionRequested', 1, () => Promise.resolve());
    this.register('File.Deleted', 1, () => Promise.resolve());
    this.register('File.Reviewed', 1, () => Promise.resolve());
    this.register('File.DeletionReplayed', 1, () => Promise.resolve());
    this.register('Video.Uploaded', 1, () => Promise.resolve());
    this.register('Video.CoverReady', 1, () => Promise.resolve());
    this.register('Checkin.Submitted', 1, projectStatisticsEvent);
    for (const eventType of [
      'Makeup.RuleUpdated',
      'Makeup.Requested',
      'Makeup.Approved',
      'Makeup.Rejected',
    ])
      this.register(eventType, 1, () => Promise.resolve());
    this.register('Makeup.Completed', 1, projectStatisticsEvent);
    this.register('Signin.SessionCreated', 1, () => Promise.resolve());
    this.register('Signin.SessionClosed', 1, () => Promise.resolve());
    this.register('Signin.Completed', 1, () => Promise.resolve());
    this.register('Checkin.VersionCreated', 1, projectStatisticsEvent);
    for (const eventType of ['Checkin.Deleted', 'Checkin.Restored', 'Checkin.Voided'])
      this.register(eventType, 1, projectStatisticsEvent);
  }

  register(eventType: string, version: number, handler: EventHandler): void {
    const key = this.key(eventType, version);
    if (this.handlers.has(key)) {
      throw new Error(`重复注册事件处理器: ${key}`);
    }
    this.handlers.set(key, handler);
  }

  async dispatch(event: QueuedDomainEvent, transaction: Prisma.TransactionClient): Promise<void> {
    const key = this.key(event.eventType, event.version);
    const handler = this.handlers.get(key);
    if (!handler) {
      throw new Error(`未注册事件处理器: ${key}`);
    }
    await handler(event, transaction);
  }

  private key(eventType: string, version: number): string {
    return `${eventType}.v${version}`;
  }
}
