import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import type { EnvironmentVariables } from '../../config/environment';
import { createLoggerOptions } from './logger-options';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
        createLoggerOptions(config.get('LOG_LEVEL', { infer: true })),
    }),
  ],
  exports: [LoggerModule],
})
export class AppLoggingModule {}
