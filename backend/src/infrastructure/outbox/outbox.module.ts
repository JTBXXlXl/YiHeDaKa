import { Module } from '@nestjs/common';
import { DomainEventProcessor } from './domain-event.processor';
import { EventHandlerRegistry } from './event-handler.registry';
import { OutboxRelayService } from './outbox-relay.service';
import { OutboxService } from './outbox.service';
import { SigninProgressBus } from '../../modules/checkin/signin-progress.bus';

@Module({
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}

@Module({
  providers: [OutboxRelayService, EventHandlerRegistry, DomainEventProcessor, SigninProgressBus],
  exports: [EventHandlerRegistry],
})
export class OutboxWorkerModule {}
